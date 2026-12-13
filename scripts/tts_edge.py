import asyncio
import json
import sys
import edge_tts

async def synthesize(text: str, voice: str, rate: str, out_mp3: str, out_words: str):
    comm = edge_tts.Communicate(text, voice=voice, rate=rate, boundary="WordBoundary")
    words = []
    with open(out_mp3, "wb") as f:
        async for chunk in comm.stream():
            if chunk["type"] == "audio":
                f.write(chunk["data"])
            elif chunk["type"] == "WordBoundary":
                start_sec = chunk["offset"] / 10_000_000.0
                dur_sec = chunk["duration"] / 10_000_000.0
                words.append({
                    "word": chunk["text"],
                    "start": round(start_sec, 4),
                    "end": round(start_sec + dur_sec, 4),
                })
    with open(out_words, "w", encoding="utf-8") as wf:
        json.dump(words, wf, indent=2)

if __name__ == "__main__":
    if len(sys.argv) < 6:
        print("Usage: tts_edge.py <text> <voice> <rate> <out.mp3> <out_words.json>", file=sys.stderr)
        sys.exit(1)
    asyncio.run(synthesize(sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5]))
