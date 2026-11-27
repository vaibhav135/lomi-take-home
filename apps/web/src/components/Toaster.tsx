import { Toaster as Sonner } from "sonner";
import { useTheme } from "@/lib/theme";

/** Sonner, coloured with our Catppuccin tokens so toasts match Latte and Mocha. */
export function Toaster() {
	const { theme } = useTheme();
	return (
		<Sonner
			theme={theme}
			position="bottom-right"
			closeButton
			toastOptions={{
				classNames: {
					toast: "!bg-card !text-card-foreground !border-border !font-sans",
					description: "!text-muted-foreground",
					success: "[&_[data-icon]]:!text-done",
					error: "[&_[data-icon]]:!text-danger",
				},
			}}
		/>
	);
}
