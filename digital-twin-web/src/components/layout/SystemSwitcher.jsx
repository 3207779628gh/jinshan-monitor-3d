import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { Icon } from "../ui/Icon";
import { cn } from "../../lib/utils";

const CURRENT_PROJECT_ID = "5299317255781640";

const APP_SYSTEMS = [
  {
    projectId: CURRENT_PROJECT_ID,
    name: "珠海金山软件园数字孪生交互系统",
    desc: "珠海 · 金山软件园",
    url: "",
  },
  {
    projectId: "6524156271522960",
    name: "金山云机房运维数字孪生系统",
    desc: "金山云 · 数据中心",
    url: "https://comate.wpsgo.com/s/DMUeK5rVEiDu/",
  },
];

function openSystem(system) {
  if (system.url) {
    window.location.assign(system.url);
  }
}

const BRAND_ICON_STYLE = {
  "--kd-color-icon-primary": "var(--accent-brand)",
};

export function SystemSwitcher() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        title="切换应用系统"
        className={cn(
          "flex h-[30px] shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2.5",
          "border border-[var(--accent-brand-line)] bg-[var(--accent-brand-dim)]",
          "text-[12.5px] font-semibold text-[var(--fg-primary)] outline-none",
          "shadow-[var(--glow-accent)]",
          "transition-colors hover:border-[var(--accent-brand)] hover:bg-[rgba(53,208,232,0.26)]",
          "data-popup-open:border-[var(--accent-brand)] data-popup-open:bg-[rgba(53,208,232,0.26)]",
        )}
      >
        <span className="flex [&_svg]:size-4" style={BRAND_ICON_STYLE}>
          {<Icon name="stack" />}
        </span>
        系统切换
        <span
          className="flex opacity-80 [&_svg]:size-3.5"
          style={{
            "--kd-color-icon-primary": "var(--accent-brand)",
          }}
        >
          {<Icon name="arrow_down_s" />}
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={8}
        className={cn(
          "w-[276px] rounded-lg p-1",
          "border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--fg-primary)]",
          "shadow-[var(--shadow-3)]",
        )}
      >
        <div className="px-2 py-1 text-[10px] tracking-[0.18em] text-[var(--fg-muted)]">
          应用系统
        </div>
        {APP_SYSTEMS.map((system) => {
          const isCurrent = system.projectId === CURRENT_PROJECT_ID;
          return (
            <DropdownMenuItem
              key={system.projectId}
              onClick={() => openSystem(system)}
              className={cn(
                "flex cursor-pointer items-start gap-2 rounded px-2 py-1.5 outline-none",
                "focus:bg-[var(--accent-brand-dim)] focus:text-[var(--fg-primary)]",
                isCurrent && "bg-[var(--accent-dim)]",
              )}
            >
              <span
                className={cn(
                  "mt-1.5 size-1.5 shrink-0 rounded-full",
                  isCurrent
                    ? "bg-[var(--accent-brand)] shadow-[var(--glow-accent)]"
                    : "bg-[var(--fg-muted)]",
                )}
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12px] leading-4 text-[var(--fg-primary)]">
                  {system.name}
                </span>
                <span className="block text-[10px] leading-4 text-[var(--fg-muted)]">
                  {system.desc}
                </span>
              </span>
              {isCurrent ? (
                <span className="mt-0.5 flex shrink-0 items-center gap-1 text-[10px] text-[var(--accent-brand)]">
                  <span className="[&_svg]:size-3">{<Icon name="target" />}</span>
                  当前
                </span>
              ) : (
                <span className="mt-0.5 shrink-0 text-[10px] text-[var(--fg-muted)]">前往</span>
              )}
            </DropdownMenuItem>
          );
        })}
        <DropdownMenuSeparator className="my-1 h-px bg-[var(--border-subtle)]" />
        <div className="px-2 pb-1 pt-0.5 text-[9.5px] leading-4 text-[var(--fg-muted)]">
          切换后在同一标签页打开目标系统预览
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
