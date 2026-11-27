export type ThemePreference = "system" | "light" | "dark";
export type Theme = "light" | "dark";

/** What is on screen: an explicit choice wins, otherwise the OS setting. */
export function resolveTheme(
	preference: ThemePreference,
	systemPrefersDark: boolean,
): Theme {
	if (preference === "system") return systemPrefersDark ? "dark" : "light";
	return preference;
}

/** A click always flips what is on screen (never a no-op step through "system"). */
export function toggledTheme(shown: Theme): Theme {
	return shown === "dark" ? "light" : "dark";
}
