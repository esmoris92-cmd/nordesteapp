// Pasa el texto de un informe (texto plano) a los bloques con que se imprime, con la estructura
// de los informes del Centro: lugar y fecha, datos del paciente, secciones, viñetas y firmas.
// El informe guardado no cambia: esto solo decide cómo se ve cada línea en la hoja.
import type { ReportSigner } from "../types";

/** Quien firma, sin su cuenta: para el texto alcanzan el nombre y la profesión. */
type Signer = Pick<ReportSigner, "name" | "specialty">;

export type ReportBlock =
  | { kind: "date"; text: string }
  | { kind: "fact"; label: string; value: string }
  | { kind: "heading"; text: string; underline: boolean }
  | { kind: "subheading"; text: string; gap: boolean }
  /** lead + emphasis: comienzo destacado de "En suma" ("Desde *Terapia ocupacional*,"). gap: viene tras un renglón vacío. */
  | { kind: "text"; text: string; gap: boolean; lead?: string; emphasis?: string }
  | { kind: "list"; items: string[] };

const MONTHS = "enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre";
const DATE_LINE = new RegExp(`^(?:[\\p{L} .]{2,60}, ?)?(?:${MONTHS})(?: de)? +\\d{4}\\.?$`, "iu");
const FACT_LINE = /^(Nombre|C\.I\.|Fecha de nacimiento|Edad cronológica|Institución educativa|Diagnóstico):\s*(.*)$/;
const BULLET = /^\s*[-–•●*]\s+(.+)$/;
const SIGNERS_HEADING = "Profesionales intervinientes:";
const SUBHEADING_MAX = 70;

const same = (a: string, b: string) => a.toLocaleLowerCase("es") === b.toLocaleLowerCase("es");

/** Una línea es un título si está escrita en mayúsculas ("DIAGNÓSTICO", "EN SUMA",
 * "ABORDAJE DE FONOAUDIOLOGÍA — Lic. Ana": lo que va después de " — " puede tener minúsculas). */
export function isHeadingLine(line: string): boolean {
  const head = line.trim().split(" — ")[0];
  if (!head || head.length > 120) return false;
  const letters = head.replace(/[^\p{L}]/gu, "");
  return letters.length >= 3 && head === head.toLocaleUpperCase("es");
}

const PLAIN_HEADINGS = ["Antecedentes", "Diagnóstico", "En suma", "Sugerencias",
  "Sugerencias para la institución educativa"];

/** Los títulos que pone "Generar informe" vuelven a minúsculas; los que escribió una persona quedan igual. */
function heading(line: string, signers: Signer[]): ReportBlock {
  const [head, ...rest] = line.trim().split(" — ");
  const bare = head.replace(/:$/, "");
  const withRest = (text: string) => [text, ...rest].join(" — ");
  const plain = PLAIN_HEADINGS.find((h) => same(h, bare));
  if (plain) return { kind: "heading", text: withRest(plain), underline: false };
  if (same(bare, "Encuadre")) return { kind: "heading", text: `${withRest("Encuadre")}:`, underline: true };
  const known = signers.flatMap((s) => [s.specialty, s.name]).find((n) => n && same(`Abordaje de ${n}`, bare));
  if (known) return { kind: "heading", text: `${withRest(`Abordaje de ${known}`)}:`, underline: true };
  return { kind: "heading", text: line.trim(), underline: /^abordaje\b/i.test(bare) };
}

/** "Desde Terapia ocupacional, …" o "Desde la perspectiva fonoaudiológica, …". */
function splitLead(line: string, signers: Signer[]) {
  const m = /^(Desde(?: la perspectiva)?) ([^,.:;]{3,90}),\s+(.+)$/.exec(line);
  if (!m) return null;
  const who = m[2].replace(/ \([^)]*\)$/, "");
  const known = m[1] !== "Desde" || signers.some((s) => s.specialty && same(s.specialty, who));
  return known ? { lead: m[1], emphasis: m[2], text: m[3] } : null;
}

export function parseReport(content: string, signers: Signer[]): ReportBlock[] {
  let lines = content.replace(/\r\n?/g, "\n").split("\n").map((l) => l.trimEnd());

  // La lista final de profesionales ya sale en las firmas: se omite solo si no agrega a nadie.
  const at = lines.lastIndexOf(SIGNERS_HEADING);
  if (at >= 0) {
    const names = lines.slice(at + 1).filter((l) => l.trim()).map((l) => l.split(" — ")[0].trim());
    if (names.length > 0 && names.every((n) => signers.some((s) => s.name === n))) lines = lines.slice(0, at);
  }

  const blocks: ReportBlock[] = [];
  let i = 0;
  const skipBlank = () => { while (i < lines.length && !lines[i].trim()) i += 1; };

  skipBlank();
  if (i < lines.length && DATE_LINE.test(lines[i].trim())) {
    blocks.push({ kind: "date", text: lines[i].trim() });
    i += 1;
    skipBlank();
  }
  if (lines[i]?.startsWith("Nombre:")) {
    for (let m = FACT_LINE.exec(lines[i]); m; m = i < lines.length ? FACT_LINE.exec(lines[i]) : null) {
      blocks.push({ kind: "fact", label: m[1], value: m[2] });
      i += 1;
    }
    // Informes generados antes: el diagnóstico venía como sección aparte, debajo de los datos.
    const facts = i;
    skipBlank();
    if (lines[i]?.trim() === "DIAGNÓSTICO") {
      i += 1;
      skipBlank();
      const first = lines[i] ?? "";
      const inline = first && !BULLET.test(first) && !isHeadingLine(first);
      blocks.push({ kind: "fact", label: "Diagnóstico", value: inline ? first.trim() : "" });
      if (inline) i += 1;
    } else i = facts;
  }

  let inSummary = false;
  let gap = false;
  for (; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) { gap = true; continue; }
    const last = blocks[blocks.length - 1];
    const bullet = BULLET.exec(line);
    if (bullet) {
      if (last?.kind === "list") last.items.push(bullet[1]);
      else blocks.push({ kind: "list", items: [bullet[1]] });
    } else if (isHeadingLine(line)) {
      const h = heading(line, signers);
      blocks.push(h);
      inSummary = h.kind === "heading" && h.text === "En suma";
    } else {
      const next = lines[i + 1]?.trim() ?? "";
      const lead = inSummary ? splitLead(line, signers) : null;
      // Un renglón corto terminado en ":" con texto debajo es un subtítulo ("Área de alimentación:").
      if (line.endsWith(":") && line.length <= SUBHEADING_MAX && next && !BULLET.test(next)) {
        blocks.push({ kind: "subheading", text: line, gap });
      } else if (lead) blocks.push({ kind: "text", gap, ...lead });
      else blocks.push({ kind: "text", text: line, gap });
    }
    gap = false;
  }
  return blocks;
}
