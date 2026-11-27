import {
	type DocumentType,
	DocumentType as DocumentTypeSchema,
} from "@lomi/contracts";
import { Upload } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { useNavigate } from "react-router";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { DOCUMENT_TYPE_LABEL } from "@/lib/labels";
import { useUpload } from "@/lib/queries";

export function UploadDialog() {
	const [open, setOpen] = useState(false);
	const [type, setType] = useState<DocumentType>("invoice");
	const [title, setTitle] = useState("");
	const [file, setFile] = useState<File | null>(null);
	const upload = useUpload();
	const navigate = useNavigate();
	const ids = { type: useId(), title: useId(), file: useId() };

	async function submit(e: FormEvent) {
		e.preventDefault();
		if (!file) return;
		const { document: doc } = await upload.mutateAsync({
			type,
			file,
			title: title.trim() || undefined,
		});
		setOpen(false);
		navigate(`/documents/${doc.id}`);
	}

	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				setOpen(next);
				if (!next) upload.reset();
			}}
		>
			<DialogTrigger asChild>
				<Button>
					<Upload className="size-4" /> Upload document
				</Button>
			</DialogTrigger>
			<DialogContent>
				<form onSubmit={submit} className="grid gap-4">
					<DialogHeader>
						<DialogTitle>Upload document</DialogTitle>
						<DialogDescription>
							Extraction starts right away. You can review values as soon as it
							finishes.
						</DialogDescription>
					</DialogHeader>
					<div className="grid gap-1.5 text-sm">
						<label htmlFor={ids.type} className="font-medium">
							Document type
						</label>
						<select
							id={ids.type}
							value={type}
							onChange={(e) => setType(e.target.value as DocumentType)}
							className="h-9 rounded-md border border-input bg-background px-3"
						>
							{DocumentTypeSchema.options.map((t) => (
								<option key={t} value={t}>
									{DOCUMENT_TYPE_LABEL[t]}
								</option>
							))}
						</select>
					</div>
					<div className="grid gap-1.5 text-sm">
						<label htmlFor={ids.title} className="font-medium">
							Title
						</label>
						<Input
							id={ids.title}
							value={title}
							onChange={(e) => setTitle(e.target.value)}
							placeholder="Defaults to the file name"
						/>
					</div>
					<div className="grid gap-1.5 text-sm">
						<label htmlFor={ids.file} className="font-medium">
							PDF
						</label>
						<Input
							id={ids.file}
							type="file"
							accept="application/pdf"
							required
							onChange={(e) => setFile(e.target.files?.[0] ?? null)}
						/>
					</div>
					{upload.error && (
						<p className="text-sm text-danger">{upload.error.message}</p>
					)}
					<DialogFooter>
						<Button type="submit" disabled={!file || upload.isPending}>
							{upload.isPending ? "Uploading…" : "Upload"}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
