import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ColumnDef } from "@tanstack/react-table";
import { DataTable } from "@/components/app/data-table";
import { renderWithIntl } from "../support/intl";

interface Row {
  id: string;
  title: string;
  priority: string;
}

const columns: ColumnDef<Row>[] = [
  { accessorKey: "title", header: "Title" },
  { accessorKey: "priority", header: "Priority" },
];

function rows(count: number): Row[] {
  return Array.from({ length: count }, (_, i) => ({
    id: String(i),
    title: `Post ${String(i).padStart(2, "0")}`,
    priority: i % 2 === 0 ? "LOW" : "HIGH",
  }));
}

describe("DataTable", () => {
  it("renders every row when under one page", () => {
    renderWithIntl(<DataTable columns={columns} data={rows(3)} />);
    expect(screen.getByText("Post 00")).toBeInTheDocument();
    expect(screen.getByText("Post 02")).toBeInTheDocument();
  });

  it("shows the empty state when there is no data", () => {
    renderWithIntl(
      <DataTable columns={columns} data={[]} emptyMessage="No posts yet." />,
    );
    expect(screen.getByText("No posts yet.")).toBeInTheDocument();
  });

  it("sorts a column when its header is clicked", async () => {
    renderWithIntl(<DataTable columns={columns} data={rows(3)} />);
    const table = screen.getByRole("table");

    await userEvent.click(screen.getByRole("button", { name: /Title/ }));

    const cells = within(table)
      .getAllByRole("row")
      .slice(1)
      .map((row) => within(row).getAllByRole("cell")[0]?.textContent);
    expect(cells).toEqual(["Post 00", "Post 01", "Post 02"]);
  });

  it("paginates beyond the default page size and disables Previous on page 1", async () => {
    renderWithIntl(<DataTable columns={columns} data={rows(15)} />);
    expect(screen.getByText("Post 00")).toBeInTheDocument();
    expect(screen.queryByText("Post 12")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Önceki" })).toBeDisabled();

    await userEvent.click(screen.getByRole("button", { name: "Sonraki" }));
    expect(screen.getByText("Post 12")).toBeInTheDocument();
  });

  it("hides a column via the Columns menu", async () => {
    renderWithIntl(<DataTable columns={columns} data={rows(2)} />);
    expect(
      screen.getByRole("columnheader", { name: /Priority/ }),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Sütunlar" }));
    await userEvent.click(
      screen.getByRole("menuitemcheckbox", { name: "Priority" }),
    );

    expect(
      screen.queryByRole("columnheader", { name: /Priority/ }),
    ).not.toBeInTheDocument();
  });
});

describe("DataTable search", () => {
  type Row = { name: string; city: string };
  const rows: Row[] = [
    { name: "Hilal Özdemir", city: "İstanbul" },
    { name: "Zeynep Yıldıran", city: "Ankara" },
    { name: "Bayram Öney", city: "İzmir" },
  ];
  const columns: ColumnDef<Row>[] = [
    { accessorKey: "name", header: "Ad" },
    { accessorKey: "city", header: "Şehir" },
  ];

  it("has no search box unless the table says what to search", () => {
    renderWithIntl(<DataTable columns={columns} data={rows} />);
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
  });

  it("filters rows as you type, ignoring accents, and says when nothing matches", async () => {
    renderWithIntl(
      <DataTable
        columns={columns}
        data={rows}
        searchText={(r) => `${r.name} ${r.city}`}
      />,
    );
    const box = screen.getByRole("searchbox", { name: "Tabloda ara" });
    await userEvent.type(box, "ozdemir istanbul");
    expect(screen.getByText("Hilal Özdemir")).toBeInTheDocument();
    expect(screen.queryByText("Zeynep Yıldıran")).not.toBeInTheDocument();

    await userEvent.clear(box);
    await userEvent.type(box, "yok böyle biri");
    expect(
      screen.getByText("“yok böyle biri” ile eşleşen kayıt yok."),
    ).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: "Aramayı temizle" }),
    );
    expect(screen.getByText("Bayram Öney")).toBeInTheDocument();
  });
});
