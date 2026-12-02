export const US_STATES = [
  ["AL", "Alabama"], ["AK", "Alaska"], ["AZ", "Arizona"], ["AR", "Arkansas"], ["CA", "California"],
  ["CO", "Colorado"], ["CT", "Connecticut"], ["DE", "Delaware"], ["DC", "District of Columbia"], ["FL", "Florida"],
  ["GA", "Georgia"], ["HI", "Hawaii"], ["ID", "Idaho"], ["IL", "Illinois"], ["IN", "Indiana"], ["IA", "Iowa"],
  ["KS", "Kansas"], ["KY", "Kentucky"], ["LA", "Louisiana"], ["ME", "Maine"], ["MD", "Maryland"], ["MA", "Massachusetts"],
  ["MI", "Michigan"], ["MN", "Minnesota"], ["MS", "Mississippi"], ["MO", "Missouri"], ["MT", "Montana"], ["NE", "Nebraska"],
  ["NV", "Nevada"], ["NH", "New Hampshire"], ["NJ", "New Jersey"], ["NM", "New Mexico"], ["NY", "New York"],
  ["NC", "North Carolina"], ["ND", "North Dakota"], ["OH", "Ohio"], ["OK", "Oklahoma"], ["OR", "Oregon"], ["PA", "Pennsylvania"],
  ["RI", "Rhode Island"], ["SC", "South Carolina"], ["SD", "South Dakota"], ["TN", "Tennessee"], ["TX", "Texas"],
  ["UT", "Utah"], ["VT", "Vermont"], ["VA", "Virginia"], ["WA", "Washington"], ["WV", "West Virginia"],
  ["WI", "Wisconsin"], ["WY", "Wyoming"],
] as const;

const stateByCode = new Map<string, string>(US_STATES.map(([code, name]) => [code, name]));
const codeByName = new Map<string, string>(US_STATES.map(([code, name]) => [name.toLowerCase(), code]));

export function normalizeUSState(value: string): string {
  const state = value.trim();
  if (!state) return "";
  const normalized = state.toUpperCase();
  if (stateByCode.has(normalized)) return normalized;
  return codeByName.get(state.toLowerCase()) ?? normalized;
}

export function stateCode(value: string | null | undefined): string {
  return value ? normalizeUSState(value) : "__unassigned__";
}

export function isUSState(value: string): boolean {
  return stateByCode.has(normalizeUSState(value));
}

export function stateNamesForFilter(value: string): string[] {
  const code = normalizeUSState(value);
  const name = stateByCode.get(code);
  return name ? [code, name] : [code];
}

export function stateLabel(value: string): string {
  const code = normalizeUSState(value);
  const name = stateByCode.get(code);
  return name ? `${code} · ${name}` : code;
}
