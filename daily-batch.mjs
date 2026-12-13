import { execFileSync } from "node:child_process";

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
// Peak Indian Shorts viewing slots in IST: 8:30 AM, 11:30 AM, 2:30 PM, 5:30 PM, 8:30 PM
const DEFAULT_IST_SLOTS_HOURS = [8.5, 11.5, 14.5, 17.5, 20.5];

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const key = argv[i];
    if (key.startsWith("--")) {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        args[key.slice(2)] = true;
      } else {
        args[key.slice(2)] = next;
        i++;
      }
    }
  }
  return args;
}

export function computePublishSchedule(count, nowMs = Date.now()) {
  // Determine current calendar day in IST (UTC+05:30)
  const istNow = new Date(nowMs + IST_OFFSET_MS);
  const year = istNow.getUTCFullYear();
  const month = istNow.getUTCMonth();
  const day = istNow.getUTCDate();
  const istMidnightUtcMs = Date.UTC(year, month, day, 0, 0, 0) - IST_OFFSET_MS;

  const minLeadMs = 20 * 60 * 1000; // Must be >= 20 min in future for YouTube publishAt
  const fallbackStepMs = 3 * 60 * 60 * 1000; // 3 hours apart if triggered late in the day

  const slots = [];
  let prevSlotMs = nowMs;

  for (let i = 0; i < count; i++) {
    let targetMs;
    if (i < DEFAULT_IST_SLOTS_HOURS.length) {
      targetMs = istMidnightUtcMs + DEFAULT_IST_SLOTS_HOURS[i] * 60 * 60 * 1000;
    } else {
      targetMs = prevSlotMs + fallbackStepMs;
    }

    const earliestAllowed = Math.max(
      nowMs + minLeadMs,
      i === 0 ? nowMs + minLeadMs : prevSlotMs + 60 * 60 * 1000
    );
    if (targetMs < earliestAllowed) {
      targetMs = i === 0 ? nowMs + minLeadMs : prevSlotMs + fallbackStepMs;
    }

    slots.push(new Date(targetMs).toISOString());
    prevSlotMs = targetMs;
  }

  return slots;
}

function formatIstReadable(isoStr) {
  const d = new Date(new Date(isoStr).getTime() + IST_OFFSET_MS);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const min = String(d.getUTCMinutes()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd} ${hh}:${min} IST`;
}

async function main() {
  const args = parseArgs(process.argv);
  const count = Math.max(
    1,
    Math.min(10, parseInt(args.count ?? process.env.SHORTS_COUNT ?? "5", 10))
  );
  const mode = args.mode ?? process.env.PUBLISH_MODE ?? "scheduled"; // "scheduled" | "public" | "private"
  const noUpload = Boolean(args["no-upload"]);
  const dryRunSlots = Boolean(args["dry-run-slots"]);

  const schedule = computePublishSchedule(count);

  console.log(`=== Daily Shorts Batch (${count} videos, mode: ${mode}) ===`);
  schedule.forEach((iso, idx) => {
    console.log(
      `  Slot #${idx + 1}: ${mode === "scheduled" ? `${formatIstReadable(iso)} (${iso})` : mode}`
    );
  });

  if (dryRunSlots) return;

  let succeeded = 0;
  const failures = [];

  for (let i = 0; i < count; i++) {
    console.log(`\n------------------------------------------------------------`);
    console.log(`Starting Short ${i + 1} of ${count}...`);
    console.log(`------------------------------------------------------------`);

    // Recompute ensure >= 20 min lead right before this video starts rendering
    const freshMinMs = Date.now() + 22 * 60 * 1000;
    const slotMs = Math.max(new Date(schedule[i]).getTime(), freshMinMs);
    const publishIso = new Date(slotMs).toISOString();

    const childArgs = ["next-warikoo-short.mjs"];
    if (noUpload) {
      childArgs.push("--no-upload");
    } else if (mode === "scheduled") {
      childArgs.push("--publish-at", publishIso);
    } else {
      childArgs.push("--privacy", mode);
    }
    if (args.voice) {
      childArgs.push("--voice", args.voice);
    }

    try {
      execFileSync(process.execPath, childArgs, { stdio: "inherit" });
      succeeded++;
    } catch (err) {
      console.error(`Short #${i + 1} failed:`, err.message);
      failures.push(`Short #${i + 1}: ${err.message}`);
    }

    // Brief cooldown between videos to stay friendly with free-tier RPM limits
    if (i < count - 1) {
      console.log("Cooling down 12s before next Short...");
      await new Promise((r) => setTimeout(r, 12000));
    }
  }

  console.log(`\n=== Batch Complete: ${succeeded}/${count} Shorts processed ===`);
  if (failures.length > 0) {
    console.error("Failures:\n" + failures.join("\n"));
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("daily-batch failed:", err.message);
  process.exit(1);
});
