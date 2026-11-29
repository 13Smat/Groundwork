/**
 * Line quantities are stored as numeric(14,4) with half-even rounding
 * (`roundQty` in `@groundwork/pricing`). Group headings show the same places.
 */
export function formatQuantity(value: string): string {
  const trimmed = value.trim();
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) {
    return value;
  }
  const negative = trimmed.startsWith("-");
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const [wholeRaw = "0", fraction = ""] = unsigned.split(".");
  const whole = wholeRaw.replace(/^0+(?=\d)/, "") || "0";
  const head = (fraction + "0000").slice(0, 4);
  const rest = fraction.slice(4);
  let scaled = BigInt(whole) * 10000n + BigInt(head);
  const fifth = rest[0] ?? "0";
  const tail = rest.slice(1);
  const fourth = Number(head[3] ?? "0");
  const roundUp = fifth > "5" || (fifth === "5" && (/[1-9]/.test(tail) || fourth % 2 === 1));
  if (roundUp) {
    scaled += 1n;
  }
  const sign = negative && scaled !== 0n ? "-" : "";
  const digits = scaled.toString().padStart(5, "0");
  const point = digits.length - 4;
  return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`;
}
