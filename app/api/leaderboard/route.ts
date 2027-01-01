import { createHandlers } from "@/lib/leaderboard/handlers";
import { openStore } from "@/lib/leaderboard/store";

/* The flying game's leaderboards (sim/README.md, "Leaderboard"). */
export const { GET, POST, PUT } = createHandlers(openStore());
