// Vistas para imprimir o guardar como PDF (con el diálogo de impresión del navegador).
import type { ReactNode } from "react";
import { api } from "../api";
import { ErrorBox, Loading } from "../components";
import { useAsync } from "../hooks";
import {
  AFFILIATION_LABELS, ageFrom, fmtDate, fmtDateTime, fullName, PATIENT_STATUS_LABELS, SEX_LABELS,
} from "../labels";
import { useSession } from "../session";
import type { Clinic, ClinicDetail, Guardian, Institution, PatientDetail, Report } from "../types";
import { ageText, answered, type Anamnesis, type Version } from "./AnamnesisPanel";
import { ANAMNESIS_SECTIONS } from "./anamnesisForm";
import { patientFacts, placeAndDate } from "./reportBuilder";
import { parseReport, type ReportBlock } from "./reportLayout";

/** Dirección del logo de la clínica; cambia cada vez que se sube uno nuevo (así no queda el viejo en caché). */
export function clinicLogoUrl(updatedAt: string): string {
  return `/api/clinic/logo?v=${encodeURIComponent(updatedAt)}`;
}

/** Dirección de la imagen del membrete (la primera hoja del PDF que subió la clínica). */
export function clinicLetterheadUrl(updatedAt: string): string {
  return `/api/clinic/letterhead?v=${encodeURIComponent(updatedAt)}`;
}

/** Márgenes del membrete en mm (los que eligió la clínica o, si falta alguno, unos comunes). */
export function letterheadMargins(clinic: Clinic) {
  return {
    top: clinic.letterhead_margin_top ?? 25,
    bottom: clinic.letterhead_margin_bottom ?? 20,
    left: clinic.letterhead_margin_left ?? 20,
    right: clinic.letterhead_margin_right ?? 20,
  };
}

/** Safari no repite los márgenes en cada hoja al imprimir: con membrete conviene Chrome. */
const IS_SAFARI = typeof navigator !== "undefined"
  && /safari/i.test(navigator.userAgent) && !/chrome|chromium|crios|edg|firefox|fxios/i.test(navigator.userAgent);

/** Informe sobre la hoja membretada de la clínica. La imagen del membrete va de fondo (en
 * todas las hojas o solo en la primera) y el texto respeta los márgenes que eligió la clínica.
 * Al imprimir, la hoja no lleva márgenes propios (@page membrete, en styles.css): los pone el recuadro del
 * texto, que los repite en cada hoja (box-decoration-break: clone). */
function LetterheadLayout({ children }: { children: ReactNode }) {
  const { clinic } = useSession();
  const m = letterheadMargins(clinic);
  const allPages = clinic.letterhead_all_pages !== false;
  // Solo en la primera hoja: las demás empiezan a 20 mm del borde (o antes, si el membrete
  // deja menos lugar arriba); el resto del lugar del membrete lo ocupa un espacio en la primera.
  const padTop = allPages ? m.top : Math.min(m.top, 20);
  return (
    <div className="letterhead-page">
      <div className="print-toolbar no-print">
        <button type="button" className="btn btn-primary" onClick={() => window.print()}>
          Imprimir o guardar como PDF
        </button>
        <button type="button" className="btn" onClick={() => window.close()}>Cerrar</button>
        <span className="muted small">
          En el diálogo de impresión, elegí "Guardar como PDF" para obtener el archivo. Dejá los márgenes en
          "Predeterminados" y la escala en 100 %.
        </span>
        {IS_SAFARI && (
          <span className="letterhead-warning small">
            Con membrete, el informe sale mejor impreso desde Google Chrome: Safari no siempre respeta los márgenes
            a partir de la segunda hoja.
          </span>
        )}
      </div>
      <div className={`letterhead-sheet${allPages ? " all-pages" : ""}`}
           style={{ padding: `${padTop}mm ${m.right}mm ${m.bottom}mm ${m.left}mm` }}>
        <img className="letterhead-img" src={clinicLetterheadUrl(clinic.letterhead_updated_at!)} alt="" />
        {padTop < m.top && <div aria-hidden="true" style={{ height: `${m.top - padTop}mm` }} />}
        {children}
      </div>
    </div>
  );
}

function PrintLayout({ title, health = false, children }: {
  title: string; health?: boolean; children: ReactNode;
}) {
  const { clinic, user } = useSession();
  return (
    <div className="print-page">
      <div className="print-toolbar no-print">
        <button type="button" className="btn btn-primary" onClick={() => window.print()}>
          Imprimir o guardar como PDF
        </button>
        <button type="button" className="btn" onClick={() => window.close()}>Cerrar</button>
        <span className="muted small">
          En el diálogo de impresión, elegí "Guardar como PDF" para obtener el archivo.
        </span>
      </div>
      <header className="print-header">
        <div>
          <span className="print-clinic">
            {clinic.logo_updated_at && (
              <img className="print-logo" src={clinicLogoUrl(clinic.logo_updated_at)} alt={`Logo de ${clinic.name}`} />
            )}
            <strong>{clinic.name}</strong>
          </span>
          <span className="muted small">Nordeste</span>
        </div>
        <h1>{title}</h1>
      </header>
      {children}
      <footer className="print-footer small">
        Impreso el {fmtDateTime(new Date().toISOString())} por {user.full_name}. Documento
        confidencial: contiene datos personales{health ? " y de salud" : ""}.
      </footer>
    </div>
  );
}

/** Hoja de un informe: sobre el membrete de la clínica o, si no subió uno, con su logo centrado. */
function ReportLayout({ children }: { children: ReactNode }) {
  const { clinic } = useSession();
  if (clinic.letterhead_updated_at) return <LetterheadLayout>{children}</LetterheadLayout>;
  return (
    <div className="print-page">
      <div className="print-toolbar no-print">
        <button type="button" className="btn btn-primary" onClick={() => window.print()}>
          Imprimir o guardar como PDF
        </button>
        <button type="button" className="btn" onClick={() => window.close()}>Cerrar</button>
        <span className="muted small">
          En el diálogo de impresión, elegí "Guardar como PDF" para obtener el archivo.
        </span>
      </div>
      <header className="report-logo">
        {clinic.logo_updated_at
          ? <img src={clinicLogoUrl(clinic.logo_updated_at)} alt={`Logo de ${clinic.name}`} />
          : <strong>{clinic.name}</strong>}
      </header>
      {children}
    </div>
  );
}

function Block({ block: b }: { block: ReportBlock }) {
  switch (b.kind) {
    case "date": return <p className="report-date">{b.text}</p>;
    case "fact": return <p className="report-fact"><strong>{b.label}:</strong> {b.value}</p>;
    case "heading": return <h2 className={b.underline ? "underlined" : undefined}>{b.text}</h2>;
    case "subheading": return <h3 className={b.gap ? "gap" : undefined}>{b.text}</h3>;
    case "list": return <ul>{b.items.map((item, i) => <li key={i}>{item}</li>)}</ul>;
    case "text": return (
      <p className={b.gap ? "gap" : undefined}>
        {b.lead && <><strong>{b.lead} <em>{b.emphasis}</em></strong>, </>}{b.text}
      </p>
    );
  }
}

export function PrintReport({ reportId }: { reportId: string }) {
  const report = useAsync(() => api.get<Report>(`/reports/${reportId}`), [reportId]);
  const patientId = report.data?.patient_id;
  // Datos de la ficha: solo hacen falta si el informe no los trae escritos (los que se escribieron en blanco).
  const record = useAsync(
    () => (patientId ? Promise.all([
      api.get<PatientDetail>(`/patients/${patientId}`),
      api.get<ClinicDetail>("/clinic").catch(() => null),
      api.get<Institution[]>(`/patients/${patientId}/institutions`).catch(() => [] as Institution[]),
    ]) : Promise.resolve(null)),
    [patientId],
  );
  if (report.loading || record.loading) return <Loading />;
  if (!report.data) return <ErrorBox message={report.error ?? "Informe no encontrado."} />;
  const r = report.data;
  if (r.status !== "final") {
    return <ErrorBox message="Solo se pueden imprimir informes finalizados." />;
  }
  // Informes generados: firman todos los que intervienen; los demás, solo el autor.
  const signers = r.signers.length > 0 ? r.signers : [{ name: r.author_name, specialty: null }];
  const blocks = parseReport(r.content, signers);
  const hasFacts = blocks.some((b) => b.kind === "fact");
  if (!hasFacts && !record.data) return <ErrorBox message={record.error ?? "Paciente no encontrado."} />;
  const when = new Date(r.finalized_at ?? r.updated_at);
  const date: ReportBlock = blocks.find((b) => b.kind === "date")
    ?? { kind: "date", text: placeAndDate(record.data?.[1] ?? null, when) };
  const facts: ReportBlock[] = hasFacts || !record.data ? []
    : patientFacts(record.data[0], record.data[2], undefined, when)
      .map(([label, value]) => ({ kind: "fact", label, value }));
  const body = [...facts, ...blocks.filter((b) => b.kind !== "date")];
  return (
    <ReportLayout>
      <article className="report-doc">
        <Block block={date} />
        <h1>{r.title}</h1>
        {body.map((b, i) => <Block key={i} block={b} />)}
        {/* Un espacio de firma por cada profesional que interviene. */}
        <div className="report-signatures">
          {signers.map((s, i) => (
            <div key={i} className="report-signature">
              <span>{s.name}</span>
              {s.specialty && <span>{s.specialty}</span>}
            </div>
          ))}
        </div>
      </article>
    </ReportLayout>
  );
}

/** Ficha de anamnesis multidisciplinaria para imprimir: la vigente o, con ``versionId``, una
 * versión anterior. Muestra solo las secciones y preguntas que tienen respuesta. */
export function PrintAnamnesis({ patientId, versionId }: { patientId: string; versionId: string | null }) {
  const patient = useAsync(() => api.get<PatientDetail>(`/patients/${patientId}`), [patientId]);
  const version = useAsync<Version | null>(
    () => (versionId
      ? api.get<Version>(`/patients/${patientId}/anamnesis/${versionId}`)
      : api.get<Anamnesis>(`/patients/${patientId}/anamnesis`).then((a) => a.current)),
    [patientId, versionId],
  );
  const institutions = useAsync(() => api.get<Institution[]>(`/patients/${patientId}/institutions`), [patientId]);
  if (patient.loading || version.loading) return <Loading />;
  if (!patient.data) return <ErrorBox message={patient.error ?? "Paciente no encontrado."} />;
  if (version.error) return <ErrorBox message={version.error} />;
  if (!version.data) return <ErrorBox message="Este paciente todavía no tiene la anamnesis completada." />;
  const p = patient.data;
  const v = version.data;
  const schools = (institutions.data ?? []).filter((i) => i.is_current).map((i) => i.name).join(" · ");
  const interviewee = [v.data.entrevistado_nombre, v.data.entrevistado_parentesco].filter(Boolean).join(" · ");
  return (
    <PrintLayout title="Ficha de anamnesis multidisciplinaria" health>
      <dl className="print-facts">
        <dt>Nombre y apellidos</dt><dd>{fullName(p)}</dd>
        <dt>Documento</dt><dd>{p.document_number ?? "—"}</dd>
        <dt>Fecha de nacimiento</dt><dd>{fmtDate(p.birth_date)}</dd>
        <dt>Edad</dt><dd>{ageText(p.birth_date)}</dd>
        <dt>Escuela</dt><dd>{schools || "—"}</dd>
        <dt>Última actualización</dt><dd>{fmtDateTime(v.created_at)} por {v.author_name}{versionId ? " (versión anterior)" : ""}</dd>
      </dl>
      {ANAMNESIS_SECTIONS.filter((s) => s.id !== "entrevistado").map((s) => {
        const groups = s.groups.map((g) => ({ g, items: answered(g, v.data) })).filter((x) => x.items.length > 0);
        if (groups.length === 0) return null; // secciones sin completar: no ocupan lugar en la hoja
        return (
          <section key={s.id} className="print-section">
            <h2>{s.title}</h2>
            {groups.map(({ g, items }, i) => (
              <div key={g.title ?? i} className="print-group">
                {g.title && <h3>{g.title}</h3>}
                <dl className="print-qa">
                  {items.map(([label, value]) => (
                    <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
                  ))}
                </dl>
              </div>
            ))}
          </section>
        );
      })}
      <div className="print-signatures">
        <div className="print-signature">
          <span>{interviewee || "Persona entrevistada"}</span>
          {interviewee && <span className="small">Persona entrevistada</span>}
          <span className="muted small">Firma</span>
        </div>
        <div className="print-signature">
          <span>Profesional</span>
          <span className="muted small">Firma y aclaración</span>
        </div>
      </div>
    </PrintLayout>
  );
}

export function PrintPatient({ patientId }: { patientId: string }) {
  const patient = useAsync(() => api.get<PatientDetail>(`/patients/${patientId}`), [patientId]);
  const guardians = useAsync(() => api.get<Guardian[]>(`/patients/${patientId}/guardians`), [patientId]);
  if (patient.loading) return <Loading />;
  if (!patient.data) return <ErrorBox message={patient.error ?? "Paciente no encontrado."} />;
  const p = patient.data;
  return (
    <PrintLayout title="Ficha del paciente">
      <dl className="print-facts">
        <dt>Nombre completo</dt><dd>{fullName(p)}</dd>
        <dt>Documento</dt><dd>{p.document_number ?? "—"}</dd>
        <dt>Sexo</dt><dd>{p.sex ? SEX_LABELS[p.sex] : "—"}</dd>
        <dt>Fecha de nacimiento</dt><dd>{fmtDate(p.birth_date)}</dd>
        <dt>Edad</dt><dd>{ageFrom(p.birth_date) ?? "—"}</dd>
        <dt>Tipo de afiliación</dt><dd>{AFFILIATION_LABELS[p.affiliation]}</dd>
        <dt>Teléfono</dt><dd>{p.phone ?? "—"}</dd>
        <dt>Correo</dt><dd>{p.email ?? "—"}</dd>
        <dt>Profesional responsable</dt><dd>{p.responsible_name ?? "Sin asignar"}</dd>
        <dt>Estado</dt><dd>{PATIENT_STATUS_LABELS[p.status]}</dd>
        <dt>Fecha de registro</dt><dd>{fmtDateTime(p.created_at)}</dd>
      </dl>
      <h2>Responsables</h2>
      {guardians.data && guardians.data.length === 0 && <p className="muted">Sin responsables cargados.</p>}
      {guardians.data && guardians.data.length > 0 && (
        <table className="print-table">
          <thead><tr><th>Nombre</th><th>Vínculo</th><th>Teléfono</th><th>Correo</th></tr></thead>
          <tbody>
            {guardians.data.map((g) => (
              <tr key={g.id}>
                <td>{g.full_name}{g.is_primary ? " (contacto principal)" : ""}</td>
                <td>{g.relationship}</td><td>{g.phone ?? "—"}</td><td>{g.email ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </PrintLayout>
  );
}
