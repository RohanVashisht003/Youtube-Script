import fs from "node:fs";

const queue = JSON.parse(fs.readFileSync("topic-queue.json", "utf8"));
const topic = queue.find((item) => item.status === "queued");

if (!topic) {
  throw new Error("No queued topic found in topic-queue.json");
}

function sipFutureValue(monthlyAmount, annualRate, years) {
  const months = years * 12;
  const r = annualRate / 12;
  return monthlyAmount * ((Math.pow(1 + r, months) - 1) / r) * (1 + r);
}

function formatINR(value) {
  return `₹${Math.round(value).toLocaleString("en-IN")}`;
}

if (topic.episode_id !== "fee-drag-1pct-15y") {
  throw new Error(`Add a calculator branch for: ${topic.episode_id}`);
}

const { monthly_amount, years, gross_annual_rate, low_fee, high_fee } = topic.params;
const invested = monthly_amount * years * 12;
const lowNetRate = gross_annual_rate - low_fee;
const highNetRate = gross_annual_rate - high_fee;

const lowCorpus = sipFutureValue(monthly_amount, lowNetRate, years);
const highCorpus = sipFutureValue(monthly_amount, highNetRate, years);
const feeDrag = lowCorpus - highCorpus;

const payload = {
  episode_id: topic.episode_id,
  format: topic.format,
  series: topic.series,
  assumptions: [
    `Illustrative ${formatINR(monthly_amount)} monthly contribution compounded monthly for ${years} years (contributions at the start of each month).`,
    `Assumes a constant ${(gross_annual_rate * 100).toFixed(1)}% gross annual return before expense ratios, taxes, and exit loads.`
  ],
  verified_facts: [
    { fact_id: "F01", label: "Monthly contribution", formatted_value: formatINR(monthly_amount), source_id: "S01" },
    { fact_id: "F02", label: "Time horizon", formatted_value: `${years} years`, source_id: "S01" },
    { fact_id: "F03", label: "Total invested", formatted_value: formatINR(invested), source_id: "S01" },
    { fact_id: "F04", label: "Low expense ratio", formatted_value: `${(low_fee * 100).toFixed(1)}%`, source_id: "S01" },
    { fact_id: "F05", label: "Higher expense ratio", formatted_value: `${(high_fee * 100).toFixed(1)}%`, source_id: "S01" },
    { fact_id: "F06", label: "Net annual return (low fee)", formatted_value: `${(lowNetRate * 100).toFixed(1)}%`, source_id: "S01" },
    { fact_id: "F07", label: "Net annual return (higher fee)", formatted_value: `${(highNetRate * 100).toFixed(1)}%`, source_id: "S01" },
    { fact_id: "F08", label: "Illustrative value (low fee)", formatted_value: formatINR(lowCorpus), source_id: "S01" },
    { fact_id: "F09", label: "Illustrative value (higher fee)", formatted_value: formatINR(highCorpus), source_id: "S01" },
    { fact_id: "F10", label: "Difference lost to fee gap", formatted_value: formatINR(feeDrag), source_id: "S01" }
  ],
  sources: [
    {
      source_id: "S01",
      title: "Illustrative monthly compounding calculation (calc.mjs)",
      publisher: "Channel Math Model",
      as_of_date: new Date().toISOString().slice(0, 10),
      url: "https://www.investor.gov/financial-tools-calculators/calculators/compound-interest-calculator"
    }
  ]
};

fs.mkdirSync("out", { recursive: true });
fs.writeFileSync(`out/${topic.episode_id}.facts.json`, JSON.stringify(payload, null, 2));
console.log(JSON.stringify(payload, null, 2));
