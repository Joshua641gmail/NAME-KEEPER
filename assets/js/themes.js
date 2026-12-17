// Offline sermon-theme matching. Book index is 0-based. The AI helper covers far more than this list.
const T = [
  ["fear and anxiety", /\b(fear|afraid|anxious|anxiety|worry|worried)\b/g, [22, 41, 10]],
  ["forgiveness", /\b(forgive|forgiven|forgiveness|grudge|offended)\b/g, [48, 4, 32]],
  ["faith", /\b(faith|believe|believing|trust)\b/g, [57, 11, 1]],
  ["peace", /\b(peace|rest|troubled|calm)\b/g, [42, 14, 27]],
  ["strength", /\b(strength|weary|tired|weak|endure)\b/g, [22, 40, 31]],
  ["salvation", /\b(salvation|saved|sinner|repent|redeemed)\b/g, [44, 10, 9]],
  ["love", /\b(love|loved|loving|charity)\b/g, [45, 13, 4]],
  ["prayer", /\b(pray|prayer|praying|intercede)\b/g, [49, 4, 6]],
];
export function themeMatch(sermon) {
  let best = null;
  for (const [name, re, [b, c, v]] of T) {
    const n = (sermon.toLowerCase().match(re) || []).length;
    if (n >= 2 && (!best || n > best.n)) best = { name, n, ref: { b, c, v } };
  }
  return best && { ...best, confidence: best.n >= 3 ? 0.86 : 0.6 };
}
