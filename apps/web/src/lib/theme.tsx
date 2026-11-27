import {
	createContext,
	type ReactNode,
	useContext,
	useEffect,
	useState,
} from "react";
import {
	resolveTheme,
	type Theme,
	type ThemePreference,
	toggledTheme,
} from "./theme-logic";

const KEY = "lomi-theme";
const media = () => window.matchMedia("(prefers-color-scheme: dark)");

function readPreference(): ThemePreference {
	try {
		const v = localStorage.getItem(KEY);
		return v === "light" || v === "dark" ? v : "system";
	} catch {
		return "system"; // storage blocked (private mode): follow the OS
	}
}

const ThemeContext = createContext<{ theme: Theme; toggle: () => void }>({
	theme: "light",
	toggle: () => {},
});

/** Latte when light, Mocha when dark. Follows the OS (live) until the reviewer picks one. */
export function ThemeProvider({ children }: { children: ReactNode }) {
	const [preference, setPreference] = useState(readPreference);
	const [systemDark, setSystemDark] = useState(() => media().matches);
	const theme = resolveTheme(preference, systemDark);

	useEffect(() => {
		const m = media();
		const onChange = () => setSystemDark(m.matches);
		m.addEventListener("change", onChange);
		return () => m.removeEventListener("change", onChange);
	}, []);

	useEffect(() => {
		document.documentElement.classList.toggle("dark", theme === "dark");
	}, [theme]);

	const toggle = () => {
		const next = toggledTheme(theme);
		setPreference(next);
		try {
			localStorage.setItem(KEY, next);
		} catch {
			// not persisted; the choice still applies for this visit
		}
	};
	return (
		<ThemeContext.Provider value={{ theme, toggle }}>
			{children}
		</ThemeContext.Provider>
	);
}

export const useTheme = () => useContext(ThemeContext);
