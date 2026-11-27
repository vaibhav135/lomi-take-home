import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

/** Join class names; later Tailwind utilities win over earlier conflicting ones (e.g. p-2 then p-4). */
export function cn(...inputs: ClassValue[]) {
	return twMerge(clsx(inputs));
}
