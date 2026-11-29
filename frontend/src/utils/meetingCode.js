const ALPHABET = "abcdefghijkmnpqrstuvwxyz";

// Generates a code like "abc-defg-hij".
export function generateMeetingCode() {
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  const chars = Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
  return `${chars.slice(0, 3)}-${chars.slice(3, 7)}-${chars.slice(7, 10)}`;
}

// Normalizes user input; returns null if it isn't a valid code.
export function normalizeMeetingCode(input) {
  const code = String(input || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-");
  return /^[a-z0-9-]{3,32}$/.test(code) ? code : null;
}
