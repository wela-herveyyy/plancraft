import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth";
import { exportBuildingToDxf } from "@/lib/floorplan/dxf";
import {
  floorplanToBuilding,
  validateBuildingPlan,
  validateFloorplan,
  type BuildingPlan,
} from "@/lib/floorplan/schema";

export async function POST(req: Request) {
  const session = await getServerSession(req.headers);
  if (!session) {
    return NextResponse.json(
      { error: "Unauthorized. Please unlock with your passkey." },
      { status: 401 }
    );
  }

  let body: { building?: unknown; floorplan?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  let building: BuildingPlan;
  if (body.building) {
    const validated = validateBuildingPlan(body.building);
    if (!validated.ok) {
      return NextResponse.json({ error: validated.error }, { status: 400 });
    }
    building = validated.data;
  } else {
    const validated = validateFloorplan(body.floorplan);
    if (!validated.ok) {
      return NextResponse.json({ error: validated.error }, { status: 400 });
    }
    building = floorplanToBuilding(validated.data);
  }

  const dxf = exportBuildingToDxf(building);
  const slug =
    building.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "floorplan";

  return new NextResponse(dxf, {
    status: 200,
    headers: {
      "Content-Type": "application/dxf; charset=utf-8",
      "Content-Disposition": `attachment; filename="${slug}.dxf"`,
      "Cache-Control": "no-store",
    },
  });
}
