import { ICONS_BY_NAME } from "../../assets/icons";

/** Inline SVG icon by file name (icon markup injected via innerHTML). */
export function Icon({ name, ...rest }) {
  const svgMarkup = ICONS_BY_NAME[name];
  return svgMarkup ? (
    <span
      aria-hidden
      dangerouslySetInnerHTML={{
        __html: svgMarkup,
      }}
      {...rest}
    />
  ) : null;
}
