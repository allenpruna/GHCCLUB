import type { FastifyInstance } from "fastify";
import { hub, type Conn } from "../lib/hub.js";
import { getUserFromRequest } from "../lib/auth.js";
import { userHasChannel } from "../lib/exp.js";
import { q } from "../lib/db.js";
import * as music from "../lib/music.js";
import { createInvite, acceptDuel, declineDuel, cancelDuel, reportProgress, reportFinish, forfeitDuel, handleDisconnect, spectatableDuelsFor } from "../lib/duel.js";
import { joinTournament, startTournamentNow, cancelTournament, reportTournamentProgress, reportTournamentFinish, forfeitTournament, handleTournamentDisconnect, cancelPendingForfeit, resendTournamentStart, resumeTournaments } from "../lib/tournament.js";
import { createGame, placeBet, cancelGame, getGameStateForChannel, placeVote } from "../lib/colorGame.js";
import { farmGetState, farmPlant, farmHarvest, farmSellItem, farmSellAll, farmBuySeed, farmBuyLandscape, farmSelectLandscape, farmWater, farmWaterBoost, farmUnlockPlot, farmUnlockAnimalSlot, farmBuyAnimal, farmBuyAnimalAuto, farmCollect, farmBuyDecoration, farmMoveDecoration, farmPlaceHome } from "../lib/farm.js";

export async function wsRoutes(app: FastifyInstance) {
  await resumeTournaments().catch(() => {});
  app.get("/ws", { websocket: true }, async (socket, req) => {
    // Capture anything a fast client sends right after open, before auth completes.
    const early: Buffer[] = [];
    let ready = false;
    let chain: Promise<void> = Promise.resolve();
    let handler: ((raw: Buffer) => Promise<void>) | null = null;
    socket.on("message", (raw: Buffer) => {
      if (!ready) { early.push(raw); return; }
      if (handler) chain = chain.then(() => handler!(raw)).catch(() => {});
    });
    const user = await getUserFromRequest(req);
    if (!user) { try { socket.send(JSON.stringify({ type: "error", error: "Not authenticated" })); socket.close(4401, "unauthorized"); } catch {} return; }
    const conn: Conn = { ws: socket, userId: user.id, username: user.username, role: user.role, avatarUrl: user.avatarUrl ?? null, channels: new Set(), voiceChannel: null, muted: false, deafened: false, lastSeen: Date.now(), voiceJoinedAt: 0, voiceBucket: 0 };
    hub.add(conn);
    cancelPendingForfeit(conn.userId);
    void resendTournamentStart(conn).catch(() => {});
    hub.send(conn, { type: "hello", user: { id: user.id, username: user.username } });
    hub.send(conn, { type: "channel_presence", channels: hub.allChannelPresence() });
    // Catch late joiners up on any duel already in progress (if not a duelist).
    for (const s of spectatableDuelsFor(conn.userId)) hub.send(conn, { type: "duel_spectate_start", ...s, status: "running" });

    const ping = setInterval(() => { try { socket.ping(); } catch {} }, 20_000);

    async function handle(raw: Buffer) {
      let msg: any; try { msg = JSON.parse(raw.toString()); } catch { return; }
      conn.lastSeen = Date.now();
      try {
        switch (msg.type) {
          case "pong": case "ping": hub.send(conn, { type: "pong" }); break;
          case "join_channel": {
            const ch = String(msg.channelId ?? "");
            if (!(await userHasChannel(conn.userId, ch))) { hub.send(conn, { type: "error", error: "Channel locked" }); break; }
            hub.joinChannel(conn, ch);
            hub.send(conn, { type: "presence", channelId: ch, members: hub.channelMembers(ch) });
            hub.send(conn, { type: "voice_peers", channelId: ch, peers: hub.voicePeers(ch) });
            const [now, queue] = await Promise.all([music.getPlaying(ch), music.getQueue(ch)]);
            hub.send(conn, { type: "music", channelId: ch, ...music.playbackState(now, queue) });
            q(`INSERT INTO system_events(channel_id,user_id,kind,payload) VALUES($1,$2,'channel_join','{}')`, [ch, conn.userId]).catch(() => {});
            hub.broadcastChannel(ch, { type: "notify", kind: "join", channelId: ch, userId: conn.userId, username: conn.username, text: `${conn.username} joined the channel` }, conn.userId);

            // Send color game state if there's an active game in this channel
            const gameState = getGameStateForChannel(ch);
            if (gameState) {
              hub.send(conn, { type: "color_game_state", ...gameState });
            }
            break;
          }
          case "leave_channel": hub.leaveChannel(conn, String(msg.channelId ?? "")); break;
          case "duel_invite": await createInvite(conn, String(msg.toUserId ?? ""), msg.wager, msg.difficulty); break;
          case "duel_accept": await acceptDuel(conn, msg.duelId, msg.toUserId); break;
          case "duel_decline": declineDuel(conn, msg.duelId, msg.toUserId); break;
          case "duel_cancel": cancelDuel(conn, msg.duelId); break;
          case "duel_progress": reportProgress(conn, msg.duelId, msg.completed ?? msg.progress); break;
          case "duel_finish": await reportFinish(conn, msg.duelId); break;
          case "duel_forfeit": await forfeitDuel(conn, msg.duelId); break;
          case "tournament_join": await joinTournament(conn, msg.tournamentId); break;
          case "tournament_start_now": await startTournamentNow(conn, msg.tournamentId); break;
          case "tournament_cancel": await cancelTournament(conn, msg.tournamentId); break;
          case "tournament_progress": await reportTournamentProgress(conn, msg.tournamentId, msg.completed ?? msg.progress); break;
          case "tournament_finish": await reportTournamentFinish(conn, msg.tournamentId); break;
          case "tournament_forfeit": await forfeitTournament(conn, msg.tournamentId); break;
          case "color_game_create": await createGame(conn, msg.channelId); break;
          case "color_game_bet": await placeBet(conn, msg.gameId, msg.color, msg.amount); break;
          case "color_game_cancel": cancelGame(conn, msg.gameId); break;
          case "color_game_vote": placeVote(conn, String(msg.gameId ?? ""), Boolean(msg.vote)); break;
          case "color_game_get_state": {
            const state = getGameStateForChannel(String(msg.channelId ?? ""));
            if (state) {
              hub.send(conn, { type: "color_game_state", ...state });
            }
            break;
          }
          case "color_game_finish": {
            // Client acknowledges dice results, server already sent finish
            break;
          }
          case "farm_get_state": await farmGetState(conn, msg); break;
          case "farm_plant": await farmPlant(conn, msg); break;
          case "farm_harvest": await farmHarvest(conn, msg); break;
          case "farm_sell_item": await farmSellItem(conn, msg); break;
          case "farm_sell_all": await farmSellAll(conn); break;
          case "farm_buy_seed": await farmBuySeed(conn, msg); break;
          case "farm_buy_landscape": await farmBuyLandscape(conn, msg); break;
          case "farm_select_landscape": await farmSelectLandscape(conn, msg); break;
          case "farm_water": await farmWater(conn, msg); break;
          case "farm_water_boost": await farmWaterBoost(conn, msg); break;
          case "farm_unlock_plot": await farmUnlockPlot(conn, msg); break;
          case "farm_unlock_animal_slot": await farmUnlockAnimalSlot(conn, msg); break;
          case "farm_buy_animal": await farmBuyAnimal(conn, msg); break;
          case "farm_buy_animal_auto": await farmBuyAnimalAuto(conn, msg); break;
          case "farm_collect": await farmCollect(conn, msg); break;
          case "farm_buy_decoration": await farmBuyDecoration(conn, msg); break;
          case "farm_move_decoration": await farmMoveDecoration(conn, msg); break;
          case "farm_place_home": await farmPlaceHome(conn, msg); break;
          case "voice_join": {
            const ch = String(msg.channelId ?? "");
            if (!(await userHasChannel(conn.userId, ch))) { hub.send(conn, { type: "error", error: "Channel locked" }); break; }
            hub.joinVoice(conn, ch);
            const [now, queue] = await Promise.all([music.getPlaying(ch), music.getQueue(ch)]);
            hub.send(conn, { type: "music", channelId: ch, ...music.playbackState(now, queue) });
            break;
          }
          case "voice_leave": hub.leaveVoice(conn); break;
          case "voice_state": hub.setVoiceState(conn, msg.muted, msg.deafened); break;
          case "signal": hub.signal(conn, String(msg.toUserId ?? ""), { kind: msg.kind, sdp: msg.sdp, candidate: msg.candidate }); break;
        }
      } catch (e: any) { hub.send(conn, { type: "error", error: e?.message ?? "error" }); }
    }

    // Process buffered early messages (in arrival order) plus all future ones sequentially.
    handler = handle;
    ready = true;
    for (const raw of early.splice(0)) chain = chain.then(() => handle(raw)).catch(() => {});
    socket.on("close", () => { clearInterval(ping); hub.remove(conn); void handleDisconnect(conn.userId); void handleTournamentDisconnect(conn.userId); });
    socket.on("error", () => { clearInterval(ping); hub.remove(conn); void handleDisconnect(conn.userId); void handleTournamentDisconnect(conn.userId); });
  });
}
