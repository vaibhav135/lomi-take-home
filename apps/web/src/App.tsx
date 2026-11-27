import { createBrowserRouter, RouterProvider } from "react-router";
import { AppShell } from "@/components/AppShell";
import { DocumentListPage } from "@/pages/DocumentListPage";
import { DocumentPage } from "@/pages/DocumentPage";

const router = createBrowserRouter([
	{
		element: <AppShell />,
		children: [
			{ path: "/", element: <DocumentListPage /> },
			{ path: "/documents/:id", element: <DocumentPage /> },
		],
	},
]);

export function App() {
	return <RouterProvider router={router} />;
}
