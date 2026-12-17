import nextVitals from "eslint-config-next/core-web-vitals";

const eslintConfig = [
  ...nextVitals,
  {
    rules: {
      // Data-fetching effects and imperative refs across existing pages are intentional.
      "react-hooks/set-state-in-effect": "off",
      "react-hooks/refs": "off",
      "react-hooks/preserve-manual-memoization": "off",
      "react-hooks/incompatible-library": "off",
    },
  },
  {
    ignores: ["node_modules/**", ".next/**", ".next-*/**", "prisma/**", "tests/**", "scripts/**"],
  },
];

export default eslintConfig;
