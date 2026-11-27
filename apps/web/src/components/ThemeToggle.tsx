import { Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTheme } from "@/lib/theme";

export function ThemeToggle() {
	const { theme, toggle } = useTheme();
	const next = theme === "dark" ? "light (Latte)" : "dark (Mocha)";
	return (
		<Button
			variant="ghost"
			size="icon"
			onClick={toggle}
			aria-label={`Switch to ${next} theme`}
			title={`Switch to ${next} theme`}
		>
			{theme === "dark" ? (
				<Sun className="size-4" />
			) : (
				<Moon className="size-4" />
			)}
		</Button>
	);
}
