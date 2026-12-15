import { useEffect, useState } from "react";

const JP = "アカサタナハマヤラワガザダバパィゥェォン";
const EN = "GO HOME CLUB";

function scrambleChar(ch: string) {
  return ch === " " ? " " : JP[Math.floor(Math.random() * JP.length)];
}

export default function GlitchLogo({ text = "GO HOME CLUB" }: { text?: string }) {
  const [display, setDisplay] = useState(text);

  useEffect(() => {
    let cancelled = false;
    const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

    const run = async () => {
      while (!cancelled) {
        // english -> japanese, one char at a time
        for (let i = 0; i < text.length; i++) {
          if (cancelled) return;
          setDisplay((prev) => {
            const arr = prev.split("");
            if (text[i] !== " ") arr[i] = scrambleChar(text[i]);
            return arr.join("");
          });
          await sleep(90);
        }
        if (cancelled) return;
        // ensure all japanese
        setDisplay(text.split("").map((ch) => (ch === " " ? " " : scrambleChar(ch))).join(""));
        await sleep(5000);
        if (cancelled) return;
        // japanese -> english, one char at a time
        for (let i = 0; i < text.length; i++) {
          if (cancelled) return;
          setDisplay((prev) => {
            const arr = prev.split("");
            arr[i] = text[i];
            return arr.join("");
          });
          await sleep(90);
        }
        if (cancelled) return;
        setDisplay(text);
        await sleep(5000);
      }
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [text]);

  const words = display.split(" ");
  return (
    <h1 className="glitch-logo" data-text={display}>
      {words[0]}
      {words.length > 1 && <> <span className="accent">{words.slice(1).join(" ")}</span></>}
    </h1>
  );
}
