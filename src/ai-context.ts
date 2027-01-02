import aiDslGuide from "../docs/ai-dsl-guide.md?raw";

export const AI_DSL_CONTEXT_ID = "ai-dsl-context";

export function mountAiDslContext(doc: Document = document): HTMLElement {
  const existing = doc.getElementById(AI_DSL_CONTEXT_ID);
  if (existing) return existing;

  const section = doc.createElement("section");
  section.id = AI_DSL_CONTEXT_ID;
  section.className = "ai-context";
  section.dataset.purpose = "caregram-dsl-ai-guide";
  section.setAttribute("aria-hidden", "true");

  const pre = doc.createElement("pre");
  pre.textContent = aiDslGuide;
  section.append(pre);

  doc.body.append(section);
  return section;
}
