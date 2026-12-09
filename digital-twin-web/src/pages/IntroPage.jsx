import { useNavigate } from "react-router";
import {
  IntroBulletList,
  IntroCard,
  IntroSection,
  IntroStat,
  IntroTable,
  IntroTag,
} from "../components/intro/IntroPrimitives";
import { IntroToc } from "../components/intro/IntroToc";
import { IntroTodoGroup } from "../components/intro/IntroTodoGroup";
import { Icon } from "../components/ui/Icon";
import {
  INTRO_ARCH_LAYERS,
  INTRO_MECHANISMS,
  INTRO_META,
  INTRO_METRICS,
  INTRO_PROBLEMS,
  INTRO_STATS,
  INTRO_TECH_STACK,
  INTRO_TODO_GROUPS,
  INTRO_VALUES,
  INTRO_WALKTHROUGH,
  getIntroSection,
} from "../data/introContent";
import { createParkOutlineShape } from "../three/builders/paving";

export function IntroPage() {
  const navigate = useNavigate();
  return (
    <div className="h-dvh w-full overflow-y-auto bg-[var(--kd-color-background-base)]">
      <header className="sticky top-0 z-20 border-b border-[var(--kd-color-line-regular)] bg-[var(--kd-color-background-base)]/95 backdrop-blur">
        {
          <div className="mx-auto flex h-16 max-w-[1280px] items-center gap-4 px-6">
            <span
              className="size-[10px] shrink-0 rotate-45 bg-[var(--kd-color-brand-normal)]"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <createParkOutlineShape className="truncate text-[15px] font-semibold leading-tight text-[var(--kd-color-text-primary)]">
                {INTRO_META.title}
              </createParkOutlineShape>
              <p className="text-[11px] text-[var(--kd-color-text-secondary)]">
                {INTRO_META.subtitle}
                {" · 版本 "}
                {INTRO_META.version}
                {" · 更新 "}
                {INTRO_META.updated}
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate("/")}
              className="kd-button kd-button-light kd-button-s ml-auto shrink-0 cursor-pointer"
            >
              <span className="flex items-center [&_svg]:size-3.5 [&_svg]:shrink-0">
                {<Icon name="home_24" />}
              </span>
              返回孪生系统
            </button>
          </div>
        }
      </header>
      <div className="mx-auto flex max-w-[1280px] gap-10 px-6 py-8">
        <aside className="w-[176px] shrink-0">{<IntroToc />}</aside>
        <main className="min-w-0 flex-1 space-y-12 pb-16">
          <IntroSection meta={getIntroSection("overview")}>
            <IntroCard title="系统定位">
              <p className="text-[13px] leading-relaxed text-[var(--kd-color-text-primary)]">
                {INTRO_META.lead}
              </p>
              <p className="mt-2 text-[13px] leading-relaxed text-[var(--kd-color-text-secondary)]">
                它同时是三个东西：面向运营的空间化指标看板、面向汇报与接待的三维演示载体、
                以及一套可复制的园区孪生底座——建筑与环境全部由参数生成，换场地只需替换场地数据与生成参数。
              </p>
            </IntroCard>
            <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
              {INTRO_STATS.map((stat) => (
                <IntroStat key={stat.label} {...stat}>
                  {stat.label}
                </IntroStat>
              ))}
            </div>
            <IntroCard en="STACK" title="技术栈">
              {
                <div className="flex flex-wrap gap-2">
                  {INTRO_TECH_STACK.map((tech) => (
                    <span
                      key={tech.name}
                      className="inline-flex items-baseline gap-1.5 rounded-[var(--kd-border-radius-small)] border border-[var(--kd-color-line-regular)] px-2 py-1"
                    >
                      <span className="text-[12px] text-[var(--kd-color-text-primary)]">
                        {tech.name}
                      </span>
                      <span className="text-[11px] text-[var(--kd-color-text-secondary)]">
                        {tech.note}
                      </span>
                    </span>
                  ))}
                </div>
              }
            </IntroCard>
          </IntroSection>
          <IntroSection meta={getIntroSection("problems")}>
            {
              <div className="grid gap-3 xl:grid-cols-2">
                {INTRO_PROBLEMS.map((problem) => (
                  <IntroCard key={problem.title} title={problem.title}>
                    <p className="text-[12px] leading-relaxed text-[var(--kd-color-text-secondary)]">
                      {problem.text}
                    </p>
                    <p className="mt-2 text-[11px] text-[var(--kd-color-text-warning)]">
                      {problem.symptom}
                    </p>
                  </IntroCard>
                ))}
              </div>
            }
          </IntroSection>
          <IntroSection meta={getIntroSection("value")}>
            {
              <div className="grid gap-3 xl:grid-cols-3">
                {INTRO_VALUES.map((value) => (
                  <IntroCard key={value.title} en={value.audience} title={value.title}>
                    <p className="text-[12px] leading-relaxed text-[var(--kd-color-text-secondary)]">
                      {value.text}
                    </p>
                    <div className="mt-3 border-t border-[var(--kd-color-line-light)] pt-3">
                      {<IntroBulletList items={value.points} />}
                    </div>
                  </IntroCard>
                ))}
              </div>
            }
          </IntroSection>
          <IntroSection meta={getIntroSection("tech")}>
            <IntroCard en="ARCHITECTURE" title="五层结构">
              {
                <IntroTable
                  columns={["层", "技术", "关键文件", "职责"]}
                  rows={INTRO_ARCH_LAYERS.map((layer) => [
                    layer.layer,
                    layer.tech,
                    layer.files,
                    layer.duty,
                  ])}
                />
              }
            </IntroCard>
            <IntroCard en="DATA FLOW" title="状态如何流动">
              {
                <p className="text-[12px] leading-relaxed text-[var(--kd-color-text-secondary)]">
                  所有交互先落到全局状态：时刻、图层、剖切、选中建筑、视角预设。引擎订阅这份状态并单向同步到
                  3D 场景，UI
                  面板读同一份状态渲染——因此面板数字、三维表现与浮层标签永远指向同一个时刻、同一栋楼，
                  不存在两处各算一遍的情况。
                </p>
              }
            </IntroCard>
            <div className="grid gap-3 xl:grid-cols-2">
              {INTRO_MECHANISMS.map((mechanism) => (
                <IntroCard
                  key={mechanism.no}
                  en={mechanism.en}
                  title={mechanism.name}
                  aside={mechanism.no}
                >
                  <p className="text-[12px] leading-relaxed text-[var(--kd-color-text-secondary)]">
                    {mechanism.summary}
                  </p>
                  <div className="mt-3 border-t border-[var(--kd-color-line-light)] pt-3">
                    {<IntroBulletList items={mechanism.points} />}
                  </div>
                </IntroCard>
              ))}
            </div>
          </IntroSection>
          <IntroSection meta={getIntroSection("effect")}>
            {
              <IntroCard en="WALKTHROUGH" title="一次完整演示的动线">
                {
                  <ol className="space-y-3">
                    {INTRO_WALKTHROUGH.map((step) => (
                      <li key={step.step} className="flex gap-3">
                        <span className="mt-[1px] w-5 shrink-0 text-[13px] text-[var(--kd-color-brand-normal)]">
                          {step.step}
                        </span>
                        <div className="min-w-0">
                          <p className="text-[13px] leading-snug text-[var(--kd-color-text-primary)]">
                            {step.action}
                          </p>
                          <p className="mt-1 text-[12px] leading-relaxed text-[var(--kd-color-text-secondary)]">
                            {step.result}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ol>
                }
              </IntroCard>
            }
          </IntroSection>
          <IntroSection meta={getIntroSection("todo")}>
            <div className="grid gap-3 xl:grid-cols-2">
              {INTRO_TODO_GROUPS.map((group) => (
                <IntroTodoGroup key={group.group} group={group}>
                  {group.group}
                </IntroTodoGroup>
              ))}
            </div>
            <p className="text-[11px] leading-relaxed text-[var(--kd-color-text-secondary)]">
              标注为「阻塞 /
              风险」的项会影响对外使用：前者缺数据来源，后者是包体积与网关上限的余量问题。
              其余为功能补齐与产品化建设，不影响当前演示。
            </p>
          </IntroSection>
          <IntroSection meta={getIntroSection("metrics")}>
            <IntroCard en="MEASURED" title="本轮实测">
              {
                <IntroTable
                  columns={["指标", "实测值", "说明"]}
                  rows={INTRO_METRICS.map((metric) => [metric.label, metric.value, metric.note])}
                />
              }
            </IntroCard>
            <div className="flex flex-wrap items-center gap-2">
              <IntroTag text="可运行" tone="success" />
              <span className="text-[11px] text-[var(--kd-color-text-secondary)]">
                本地预览、构建与打包均已跑通；性能数值取自测试环境，实际设备以现场为准。
              </span>
            </div>
          </IntroSection>
          <footer className="border-t border-[var(--kd-color-line-regular)] pt-5">
            {
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => navigate("/")}
                  className="kd-button kd-button-primary kd-button-s cursor-pointer"
                >
                  进入三维总览
                </button>
                <span className="text-[11px] text-[var(--kd-color-text-secondary)]">
                  本文所述技术事实均可在工程代码中追溯；数据口径按来源标注，估算与模拟部分不作真实值使用。
                </span>
              </div>
            }
          </footer>
        </main>
      </div>
    </div>
  );
}
