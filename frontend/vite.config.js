import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// BASE_PATH lets the same build run at the domain root (default) or under a sub-path such as /console/ on GitHub Pages.
export default defineConfig({ base: process.env.BASE_PATH || "/", plugins: [react()], server: { port: 5173 } });
