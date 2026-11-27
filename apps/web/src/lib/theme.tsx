import {
	createContext,
	type ReactNode,
	useContext,
	useEffect,
	useState,
} from "react";

export type ThemePreference = "system" | "light" | "dark";
const KEY = "lomi-theme";

function readPreference(): ThemePreference {
	try {
		const v = localStorage.getItem(KEY);
		return v === "light" || v === "dark" ? v : "system";
	} catch {
		return "system"; // storage blocked (private mode): fall back to the system setting
	}
}

const ThemeContext = createContext<{
	preference: ThemePreference;
	setPreference: (p: ThemePreference) => void;
}>({
	preference: "system",
	setPreference: () => {},
});

/** Latte when light, Mocha when dark; "system" follows the OS and reacts when it changes. */
export function ThemeProvider({ children }: { children: ReactNode }) {
	const [preference, setPreferenceState] = useState(readPreference);

	useEffect(() => {
		const media = window.matchMedia("(prefers-color-scheme: dark)");
		const apply = () =>
			document.documentElement.classList.toggle(
				"dark",
				preference === "dark" || (preference === "system" && media.matches),
			);
		apply();
		media.addEventListener("change", apply);
		return () => media.removeEventListener("change", apply);
	}, [preference]);

	const setPreference = (p: ThemePreference) => {
		setPreferenceState(p);
		try {
			localStorage.setItem(KEY, p);
		} catch {
			// not persisted; the choice still applies for this visit
		}
	};
	return (
		<ThemeContext.Provider value={{ preference, setPreference }}>
			{children}
		</ThemeContext.Provider>
	);
}

export const useTheme = () => useContext(ThemeContext);
