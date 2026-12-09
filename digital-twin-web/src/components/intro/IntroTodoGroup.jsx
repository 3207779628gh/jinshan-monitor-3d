import { IntroCard, IntroTag } from "./IntroPrimitives";

const TODO_TAG_TONES = {
  阻塞: "error",
  缺陷: "error",
  风险: "error",
  优化: "brand",
  暂缓: "neutral",
};

export function IntroTodoGroup({ group }) {
  return (
    <IntroCard en={group.en} title={group.group} aside={`${group.items.length} 项`}>
      {
        <ul className="space-y-2.5">
          {group.items.map((item) => (
            <li key={item.text} className="flex gap-2">
              <IntroTag text={item.tag} tone={TODO_TAG_TONES[item.tag] ?? "warning"} />
              <div className="min-w-0">
                <p className="text-[13px] leading-snug text-[var(--kd-color-text-primary)]">
                  {item.text}
                </p>
                <p className="mt-1 text-[12px] leading-relaxed text-[var(--kd-color-text-secondary)]">
                  {item.note}
                </p>
              </div>
            </li>
          ))}
        </ul>
      }
    </IntroCard>
  );
}
