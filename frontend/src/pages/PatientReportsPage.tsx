// Informes por paciente: quién tiene el informe completo (verde) o incompleto (rojo), e imprimirlo.
import { useEffect, useState, type FormEvent } from "react";
import { api } from "../api";
import { Badge, Card, Empty, ErrorBox, Field, Loading } from "../components";
import { useAsync } from "../hooks";
import { fmtDateTime, PATIENT_STATUS_LABELS } from "../labels";
import { isTitular, useSession } from "../session";
import type { PatientReportsItem } from "../types";

const PAGE_SIZE = 50;

export function PatientReportsPage() {
  const { user, clinic, branch: activeBranch, branches } = useSession();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [report, setReport] = useState("");
  const [status, setStatus] = useState("");
  // "" = sucursal activa (profesionales: todos sus pacientes); "all" = todas las que puedo ver.
  const [branch, setBranch] = useState("");
  const [page, setPage] = useState(1);
  // Busca mientras se escribe (con una pausa breve para no consultar en cada letra).
  useEffect(() => {
    const value = search.trim();
    if (value === query) return undefined;
    const timer = setTimeout(() => { setQuery(value); setPage(1); }, 350);
    return () => clearTimeout(timer);
  }, [search, query]);
  const rows = useAsync(
    () => api.getPage<PatientReportsItem>("/patient-reports", {
      q: query, report, status, branch, page: String(page), page_size: String(PAGE_SIZE),
    }),
    [query, report, status, branch, page],
  );
  const list = rows.data?.items;
  const total = rows.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const anyFilter = Boolean(query || report || status || branch);
  const canUploadLetterhead = user.role === "admin" || isTitular(user, clinic);

  /** Cambia un filtro y vuelve a la primera página. */
  const filter = (set: (value: string) => void) => (e: { target: { value: string } }) => {
    set(e.target.value);
    setPage(1);
  };

  function onSearch(event: FormEvent) {
    event.preventDefault();
    setQuery(search.trim());
    setPage(1);
  }

  function clearFilters() {
    setSearch(""); setQuery(""); setReport(""); setStatus(""); setBranch(""); setPage(1);
  }

  return (
    <>
      <div className="page-title"><h1>Informes por paciente</h1></div>
      <p className="muted">
        <Badge tone="ok">Completo</Badge> el informe está finalizado, listo para imprimir.{" "}
        <Badge tone="danger">Incompleto</Badge> no tiene informe finalizado, o se empezó uno nuevo y falta terminarlo.
      </p>
      {!clinic.letterhead_updated_at && (
        <p className="alert alert-warn">
          La clínica todavía no tiene membrete cargado: los informes salen con el logo y el nombre.{" "}
          {canUploadLetterhead
            ? <a href={user.role === "admin" ? "#/usuarios" : "#/consultorio"}>
                {user.role === "admin" ? "Cargalo en Usuarios, pestaña Clínica" : "Cargalo en Mi consultorio"}
              </a>
            : "Administración puede cargarlo."}
        </p>
      )}

      <Card>
        <form className="toolbar" onSubmit={onSearch} role="search">
          <Field label="Buscar por nombre, apellido o documento">
            {(id) => (
              <input id={id} type="search" value={search} maxLength={100} autoComplete="off"
                     onChange={(e) => setSearch(e.target.value)} />
            )}
          </Field>
          <Field label="Informe">
            {(id) => (
              <select id={id} value={report} onChange={filter(setReport)}>
                <option value="">Todos</option>
                <option value="incomplete">Incompletos</option>
                <option value="complete">Completos</option>
              </select>
            )}
          </Field>
          <Field label="Estado del paciente">
            {(id) => (
              <select id={id} value={status} onChange={filter(setStatus)}>
                <option value="">Todos</option>
                {Object.entries(PATIENT_STATUS_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            )}
          </Field>
          {!isTitular(user, clinic) && (
            <Field label="Sucursal">
              {(id) => (
                <select id={id} value={branch} onChange={filter(setBranch)}>
                  <option value="">
                    {user.role === "professional" ? "Todas (mis pacientes)" : `${activeBranch.name} (actual)`}
                  </option>
                  {user.role !== "professional" && (
                    <option value="all">
                      {user.role === "reception" ? "Todas las que puedo ver" : "Todas las sucursales"}
                    </option>
                  )}
                  {user.role === "admin" && branches.filter((b) => b.id !== activeBranch.id).map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
              )}
            </Field>
          )}
          {anyFilter && (
            <button type="button" className="btn" onClick={clearFilters}>Limpiar filtros</button>
          )}
        </form>

        {rows.loading && <Loading />}
        <ErrorBox message={rows.error} />
        {list && list.length === 0 && (
          <Empty>{anyFilter ? "No hay pacientes que coincidan con la búsqueda." : "Todavía no hay pacientes."}</Empty>
        )}
        {list && list.length > 0 && (
          <div className="table-wrap table-cards">
            <table>
              <thead>
                <tr>
                  <th scope="col">Paciente</th>
                  <th scope="col">Documento</th>
                  <th scope="col">Sucursal</th>
                  <th scope="col">Responsable</th>
                  <th scope="col">Informe</th>
                  <th scope="col">Último finalizado</th>
                  <th scope="col">Imprimir</th>
                </tr>
              </thead>
              <tbody>{list.map((r) => <Row key={r.patient_id} row={r} />)}</tbody>
            </table>
          </div>
        )}
        {list && total > 0 && (
          <nav className="pager" aria-label="Páginas del listado">
            <span className="muted small">
              Mostrando {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} de {total} pacientes
            </span>
            {pages > 1 && (
              <span className="title-actions">
                <button type="button" className="btn btn-small" disabled={page <= 1}
                        onClick={() => setPage(page - 1)}>← Anterior</button>
                <span className="small">Página {page} de {pages}</span>
                <button type="button" className="btn btn-small" disabled={page >= pages}
                        onClick={() => setPage(page + 1)}>Siguiente →</button>
              </span>
            )}
          </nav>
        )}
      </Card>
    </>
  );
}

function Row({ row: r }: { row: PatientReportsItem }) {
  const surnames = [r.last_name, r.second_last_name].filter(Boolean).join(" ");
  const names = [r.first_name, r.middle_name].filter(Boolean).join(" ");
  const reportsTab = `#/pacientes/${r.patient_id}?pestana=informes`;
  // Administración y Recepción (has_draft null) no ven los borradores.
  const detail = !r.complete && r.report_id ? "hay uno nuevo sin terminar"
    : r.has_draft === null ? null
    : !r.complete ? (r.has_draft ? "en borrador" : "sin empezar")
    : r.has_draft ? "queda un borrador anterior" : null;
  return (
    <tr>
      <td className="card-title"><a href={reportsTab}>{surnames}, {names}</a></td>
      <td data-label="Documento">{r.document_number ?? "—"}</td>
      <td data-label="Sucursal">{r.branch_name ?? "—"}</td>
      <td data-label="Responsable">{r.responsible_name ?? <span className="muted">Sin asignar</span>}</td>
      <td data-label="Informe">
        <span>
          <Badge tone={r.complete ? "ok" : "danger"}>{r.complete ? "Completo" : "Incompleto"}</Badge>
          {detail && <span className="muted small block">{detail}</span>}
        </span>
      </td>
      <td data-label="Último finalizado">
        {r.report_id ? (
          <span>
            {r.report_title}
            <span className="muted small block">
              {r.finalized_at && fmtDateTime(r.finalized_at)}
              {r.final_count > 1 && <> · <a href={reportsTab}>ver los {r.final_count}</a></>}
            </span>
          </span>
        ) : "—"}
      </td>
      <td data-label="Imprimir">
        {r.report_id
          ? <a className="btn btn-small" href={`#/imprimir/informe/${r.report_id}`} target="_blank" rel="noopener"
               aria-label={`Imprimir el informe de ${names} ${surnames}`}>Imprimir</a>
          : <span className="muted small">No disponible</span>}
      </td>
    </tr>
  );
}
