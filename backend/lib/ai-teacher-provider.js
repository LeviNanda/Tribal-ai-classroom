/**
 * Provider-independent Santali AI Teacher adapter (foundation).
 *
 * IMPORTANT: No production LLM is selected until Santali (Ol Chiki) quality
 * evaluations pass with native reviewers. This stub returns null so the
 * rule-based teaching engine uses approved lesson content only.
 *
 * Future providers should implement: generate({ system, messages, context }) => { text, usage }
 */
async function generateTeachingResponse() {
  return null;
}

module.exports = { generateTeachingResponse };
