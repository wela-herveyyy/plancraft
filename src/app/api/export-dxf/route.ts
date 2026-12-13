import { NextResponse } from "next/server";
import { exportDocumentToDxf } from "@/lib/cad/dxf";
import type { CadDocument } from "@/lib/cad/types";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { doc?: CadDocument };
    if (!body.doc || !Array.isArray(body.doc.floors)) {
      return NextResponse.json({ error: "Invalid CAD document." }, { status: 400 });
    }
    const dxf = exportDocumentToDxf(body.doc);
    const slug = (body.doc.title || "blueprint")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    return new NextResponse(dxf, {
      headers: {
        "Content-Type": "application/dxf; charset=utf-8",
        "Content-Disposition": `attachment; filename="${slug || "blueprint"}.dxf"`,
      },
    });
  } catch {
    return NextResponse.json({ error: "Failed to export DXF." }, { status: 500 });
  }
}
