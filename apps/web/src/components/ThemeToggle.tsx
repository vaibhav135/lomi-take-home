import { Monitor, Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { type ThemePreference, useTheme } from "@/lib/theme";

const NEXT: Record<ThemePreference, ThemePreference> = {
	system: "light",
	light: "dark",
	dark: "system",
};
const ICON = { system: Monitor, light: Sun, dark: Moon };
const LABEL = {
	system: "Match system",
	light: "Light (Latte)",
	dark: "Dark (Mocha)",
};

export function ThemeToggle() {
	const { preference, setPreference } = useTheme();
	const Icon = ICON[preference];
	return (
		<Button
			variant="ghost"
			size="icon"
			onClick={() => setPreference(NEXT[preference])}
			aria-label={`Theme: ${LABEL[preference]}. Switch to ${LABEL[NEXT[preference]]}`}
			title={`Theme: ${LABEL[preference]}`}
		>
			<Icon className="size-4" />
		</Button>
	);
}
