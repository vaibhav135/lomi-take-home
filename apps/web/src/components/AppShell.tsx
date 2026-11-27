import { Link, Outlet } from "react-router";
import { ThemeToggle } from "./ThemeToggle";

export function AppShell() {
	return (
		<div className="min-h-dvh">
			<header className="border-b bg-card/60">
				<div className="mx-auto flex h-14 max-w-[90rem] items-center justify-between px-4">
					<Link to="/" className="font-semibold tracking-tight">
						Lomi{" "}
						<span className="font-normal text-muted-foreground">review</span>
					</Link>
					<ThemeToggle />
				</div>
			</header>
			<main className="mx-auto max-w-[90rem] px-4 py-8">
				<Outlet />
			</main>
		</div>
	);
}
