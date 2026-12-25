import type { MetadataRoute } from "next";
import { GAME_NAME, GAME_NAME_PARTS } from "@/game/config";
import { pitch } from "@/game/copy";

/** Lets the game sit on a home screen and open without browser bars. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: GAME_NAME,
    short_name: GAME_NAME_PARTS[0],
    description: pitch(),
    start_url: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#060508",
    theme_color: "#060508",
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
      { src: "/apple-icon", sizes: "180x180", type: "image/png" },
    ],
  };
}
