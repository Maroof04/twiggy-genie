import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        cream: "#FAF8F5",
        navy: "#16213E",
        coral: "#E05A47",
        "coral-dark": "#C84836",
        sand: "#EDE8E0",
      },
    },
  },
  plugins: [],
};

export default config;
