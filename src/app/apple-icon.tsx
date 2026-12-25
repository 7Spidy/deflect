import { ImageResponse } from "next/og";

export const dynamic = "force-static";
export const size = { width: 180, height: 180 };
export const contentType = "image/png";

/** The home-screen icon: the same blade on the same gold line as icon.svg, on a full square. */
const MARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#060508"/><path d="M16 14 L44 42" stroke="#cfc9d0" stroke-width="5" stroke-linecap="round"/><path d="M10 45 H54" stroke="#d4af37" stroke-width="4" stroke-linecap="round"/><path d="M44 37 l6 8 -6 8 -6 -8z" fill="#f6e4a8"/></svg>`;

export default function AppleIcon() {
  return new ImageResponse(
    (
      <img alt="" width={180} height={180} src={`data:image/svg+xml;utf8,${encodeURIComponent(MARK)}`} />
    ),
    size,
  );
}
