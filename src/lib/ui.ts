export function statusOf(stage: string) {
  if (stage === "completed") return { label: "Completed", cls: "green" };
  if (stage === "review") return { label: "Needs review", cls: "amber" };
  if (stage === "importing") return { label: "Importing", cls: "gray" };
  return { label: "Processing", cls: "" };
}

