from docx import Document
from docx.shared import Inches, Pt, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT, WD_CELL_VERTICAL_ALIGNMENT
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.enum.section import WD_SECTION
from pathlib import Path

ROOT = Path('/home/casa-sanchez/Escritorio/Metrologia_USC_NEXJS')
OUT = ROOT / 'documentacion' / 'MANUAL_USUARIO_SISTEMA_METROLOGIA_USC_APA.docx'
LOGO = ROOT / 'Backend' / 'src' / 'templates' / 'logo-universidad-usc.jpg'
BLUE = '005A9C'
NAVY = '14304A'
PALE = 'EAF2F8'
INK = '1D2733'
GRAY = '5C6770'

doc = Document()
sec = doc.sections[0]
sec.top_margin = Inches(1)
sec.bottom_margin = Inches(1)
sec.left_margin = Inches(1)
sec.right_margin = Inches(1)
sec.header_distance = Inches(.45)
sec.footer_distance = Inches(.45)

styles = doc.styles
normal = styles['Normal']
normal.font.name = 'Arial'; normal.font.size = Pt(11); normal.font.color.rgb = RGBColor.from_string(INK)
normal._element.rPr.rFonts.set(qn('w:ascii'), 'Arial'); normal._element.rPr.rFonts.set(qn('w:hAnsi'), 'Arial')
normal.paragraph_format.line_spacing = 1.5
normal.paragraph_format.space_after = Pt(6)
for name, size, color in [('Title', 24, NAVY), ('Heading 1', 17, NAVY), ('Heading 2', 13, BLUE), ('Heading 3', 11, NAVY)]:
    st = styles[name]
    st.font.name = 'Arial'; st.font.size = Pt(size); st.font.bold = name != 'Title'; st.font.color.rgb = RGBColor.from_string(color)
    st._element.rPr.rFonts.set(qn('w:ascii'), 'Arial'); st._element.rPr.rFonts.set(qn('w:hAnsi'), 'Arial')
    st.paragraph_format.keep_with_next = True
    st.paragraph_format.space_before = Pt(12 if name != 'Title' else 0)
    st.paragraph_format.space_after = Pt(6)
styles['Heading 1'].paragraph_format.page_break_before = False

def shade(cell, color):
    tcPr = cell._tc.get_or_add_tcPr(); shd = OxmlElement('w:shd'); shd.set(qn('w:fill'), color); tcPr.append(shd)

def set_cell_text(cell, text, bold=False, color=INK, size=9):
    cell.text = ''
    p = cell.paragraphs[0]; p.paragraph_format.space_after = Pt(0); p.paragraph_format.line_spacing = 1.05
    r = p.add_run(str(text)); r.bold = bold; r.font.name = 'Arial'; r.font.size = Pt(size); r.font.color.rgb = RGBColor.from_string(color)
    r._element.rPr.rFonts.set(qn('w:ascii'), 'Arial'); r._element.rPr.rFonts.set(qn('w:hAnsi'), 'Arial')
    cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER

def table(headers, rows, widths=None, size=9):
    t = doc.add_table(rows=1, cols=len(headers)); t.alignment = WD_TABLE_ALIGNMENT.CENTER; t.style = 'Table Grid'
    t.autofit = False
    for i, h in enumerate(headers):
        set_cell_text(t.rows[0].cells[i], h, True, 'FFFFFF', size); shade(t.rows[0].cells[i], NAVY)
    trPr = t.rows[0]._tr.get_or_add_trPr(); repeat = OxmlElement('w:tblHeader'); repeat.set(qn('w:val'), 'true'); trPr.append(repeat)
    for ridx, row in enumerate(rows):
        cells = t.add_row().cells
        for i, value in enumerate(row):
            set_cell_text(cells[i], value, False, INK, size)
            if ridx % 2 == 1: shade(cells[i], 'F4F7FA')
    if widths:
        for row in t.rows:
            for i, width in enumerate(widths): row.cells[i].width = Inches(width)
    doc.add_paragraph().paragraph_format.space_after = Pt(0)
    return t

def para(text='', bold_lead=None, italic=False):
    p = doc.add_paragraph()
    p.paragraph_format.line_spacing = 1.5; p.paragraph_format.space_after = Pt(6)
    if bold_lead and text.startswith(bold_lead):
        p.add_run(bold_lead).bold = True; p.add_run(text[len(bold_lead):])
    else:
        r = p.add_run(text); r.italic = italic
    return p

def bullets(items):
    for text in items:
        p = doc.add_paragraph(); p.paragraph_format.left_indent = Inches(.25); p.paragraph_format.first_line_indent = Inches(-.18); p.paragraph_format.line_spacing = 1.3; p.paragraph_format.space_after = Pt(3); p.add_run('•  ' + str(text))

def numbered(items):
    for idx, text in enumerate(items, 1):
        p = doc.add_paragraph(); p.paragraph_format.left_indent = Inches(.25); p.paragraph_format.first_line_indent = Inches(-.25); p.paragraph_format.line_spacing = 1.3; p.paragraph_format.space_after = Pt(4); p.add_run(f'{idx}.  {text}')

def h1(text): doc.add_heading(text, level=1)
def h2(text): doc.add_heading(text, level=2)
def h3(text): doc.add_heading(text, level=3)

FIG = ROOT / 'documentacion' / 'capturas-manual'
def add_figure(number, title, filename, note):
    p = doc.add_paragraph(); p.paragraph_format.keep_with_next = True; p.paragraph_format.space_before = Pt(8); p.paragraph_format.space_after = Pt(2)
    r = p.add_run(f'Figura {number}'); r.bold = True
    p = doc.add_paragraph(); p.paragraph_format.keep_with_next = True; p.paragraph_format.space_after = Pt(5)
    r = p.add_run(title); r.italic = True
    p = doc.add_paragraph(); p.alignment = WD_ALIGN_PARAGRAPH.CENTER; p.paragraph_format.keep_with_next = True; p.paragraph_format.space_after = Pt(2)
    from PIL import Image
    img_path = FIG / filename
    with Image.open(img_path) as im:
        w, h = im.size
    width = min(5.35, 6.25 * w / h)
    p.add_run().add_picture(str(img_path), width=Inches(width))
    p = doc.add_paragraph(); p.paragraph_format.line_spacing = 1.0; p.paragraph_format.space_after = Pt(6)
    r = p.add_run('Nota. ' + note); r.italic = True; r.font.size = Pt(9)

def page_field(p):
    p.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    r = p.add_run()
    fld = OxmlElement('w:fldSimple'); fld.set(qn('w:instr'), 'PAGE'); r._r.addnext(fld)

# APA-style student-paper page number, with a compact USC running label.
header = sec.header.paragraphs[0]
header.alignment = WD_ALIGN_PARAGRAPH.LEFT
r = header.add_run('SISTEMA DE GESTIÓN DEL LABORATORIO DE METROLOGÍA USC')
r.font.name = 'Arial'; r.font.size = Pt(8); r.font.color.rgb = RGBColor.from_string(GRAY)
footer = sec.footer.paragraphs[0]
page_field(footer)

# Portada
p = doc.add_paragraph(); p.alignment = WD_ALIGN_PARAGRAPH.CENTER; p.paragraph_format.space_before = Pt(32); p.paragraph_format.space_after = Pt(24)
p.add_run().add_picture(str(LOGO), width=Inches(1.28))
p = doc.add_paragraph(); p.alignment = WD_ALIGN_PARAGRAPH.CENTER; p.paragraph_format.space_before = Pt(35); p.paragraph_format.space_after = Pt(22)
r = p.add_run('Manual de usuario del sistema de gestión del laboratorio de metrología USC'); r.bold = True; r.font.name='Arial'; r.font.size=Pt(20); r.font.color.rgb=RGBColor.from_string(NAVY)
for line in ['Cristian Sánchez Mosquera', 'Universidad Santiago de Cali', 'Laboratorio de Metrología', '25 de noviembre de 2026']:
    p=doc.add_paragraph(); p.alignment=WD_ALIGN_PARAGRAPH.CENTER; p.paragraph_format.space_after=Pt(8); p.add_run(line)
doc.add_page_break()

h1('Propósito y alcance')
para('Este manual explica cómo ingresar, navegar y completar las tareas del Sistema de Gestión del Laboratorio de Metrología USC. Presenta una guía por pantalla, identifica las acciones permitidas para cada rol y describe qué hacer cuando una validación o un envío por correo falla. Está dirigido a Secretaría, Dirección Técnica, personal técnico, Coordinación y Gestión Comercial.')
para('Las acciones descritas reflejan la definición de permisos y controles revisados en el proyecto. Una acción puede depender además del estado del registro, la configuración de plantillas, la disponibilidad de documentos y el permiso particular concedido a la cuenta. Si un botón no aparece, primero verifica el rol y el estado del registro; no uses la cuenta de otra persona.')
h2('Cómo leer esta guía')
table(['Señal', 'Significado'], [
    ('Puede', 'El rol tiene el permiso de la acción en la configuración base revisada.'),
    ('Parcial', 'Puede consultar o completar algunas acciones, pero no todas las acciones del módulo.'),
    ('No puede', 'El permiso base está desactivado o el módulo no aparece para ese rol.'),
    ('Condicionado', 'Además del rol, el sistema exige estado, datos o documentos previos.'),
], [1.2, 5.7], 9)

h1('1. Ingreso, navegación y permisos')
h2('Iniciar y cerrar sesión')
numbered([
    'Abre la dirección HTTPS del sistema entregada por el laboratorio.',
    'Escribe el correo institucional y la contraseña asignados a tu cuenta y pulsa Ingresar.',
    'Al abrirse el panel principal, usa el menú lateral para cambiar de módulo. La cuenta solo muestra las secciones que tienen al menos un permiso activo.',
    'Cierra la sesión desde Cerrar sesión cuando termines, especialmente en un computador compartido.',
])
para('La sesión vence después del periodo de inactividad configurado (la pantalla actual informa 30 minutos). Si aparece la pregunta para continuar, elige continuar solo si sigues usando la aplicación. Si cierras sesión o la sesión expira y vuelve al login, el aviso de continuidad deja de aplicar. Si el aviso reaparece fuera del panel autenticado, vuelve a iniciar sesión y reporta el comportamiento al administrador.')
h2('Roles incluidos en la guía')
table(['Rol', 'Responsabilidad habitual'], [
    ('Secretaria', 'Gestión de clientes y cotizaciones, registro de recepciones, operación de entrega y tareas administrativas operativas.'),
    ('Director Técnico', 'Supervisión integral, asignaciones, revisión, firma según permisos, reportes y administración del sistema.'),
    ('Técnico', 'Trabajo sobre OT asignadas, carga de informes y tareas de recepción/calibración autorizadas.'),
    ('Coordinadora', 'Coordinación operativa, gestión comercial, parámetros, revisión de certificados no acreditados y reportes.'),
    ('Gestor Comercial', 'Gestión comercial, cotizaciones, asignaciones y consulta de indicadores, con restricciones operativas.'),
], [1.45, 5.45], 9)
h2('Vista comparativa de módulos')
table(['Módulo', 'Secretaria', 'Director', 'Técnico', 'Coord.', 'Gestor'], [
    ('Dashboard', 'Sí', 'Sí', 'Sí', 'Sí', 'Sí'),
    ('Clientes', 'Parcial', 'Sí', 'No', 'Parcial', 'Sí'),
    ('Cotizaciones / seguimiento', 'Sí', 'Sí', 'No', 'Sí', 'Sí'),
    ('Importar OT', 'Sí', 'Sí', 'No', 'Sí', 'Sí'),
    ('Órdenes de trabajo', 'Parcial', 'Sí', 'Parcial', 'Sí', 'Parcial'),
    ('Recepción de equipos', 'Sí', 'Sí', 'Sí', 'Sí', 'No'),
    ('Calibración e informes', 'No', 'Sí', 'Sí', 'Sí', 'No'),
    ('Revisión de certificados', 'No', 'Sí*', 'No', 'Sí*', 'No'),
    ('Entrega y envío', 'Sí', 'Sí', 'Vista previa', 'Sí', 'Vista previa'),
    ('Reportes y consolidados', 'No', 'Sí', 'No', 'Sí', 'Sí'),
    ('Administración', 'No', 'Sí', 'No', 'Parcial', 'No'),
], [1.75, .85, .8, .75, .8, .8], 8)
para('* La revisión y firma de certificados acreditados y no acreditados se controlan con permisos diferentes. La cuenta Director debe tener concedida la acción específica de revisión o firma para cada tipo; el seed puede aplicar permisos mediante actualizaciones idempotentes. Secretaría y Gestor Comercial no gestionan usuarios ni la bitácora. Técnico puede consultar OT según su permiso, pero no asignar técnicos en la base de permisos revisada.', italic=True)
h2('Detalle de acciones sensibles por rol')
table(['Acción', 'Secretaria', 'Director', 'Técnico', 'Coordinadora', 'Gestor Comercial'], [
    ('Crear/editar cliente', 'Sí', 'Sí', 'No', 'Sí', 'Sí'),
    ('Activar/desactivar cliente', 'No', 'Sí', 'No', 'No', 'Sí'),
    ('Crear/enviar cotización', 'Sí', 'Sí', 'No', 'Sí', 'Sí'),
    ('Cambiar catálogo de tarifas', 'No', 'Sí', 'No', 'Sí', 'Sí'),
    ('Asignar técnico a OT', 'No', 'Sí', 'No', 'Sí', 'Sí'),
    ('Editar contenido de OT', 'Sí', 'Sí', 'Sí', 'Sí', 'No'),
    ('Adjuntar PDF de calibración', 'No', 'Sí', 'Sí', 'Sí', 'No'),
    ('Marcar OT pagada / enviar', 'Sí', 'Sí', 'No', 'Sí', 'No'),
    ('Consultar factura archivada', 'Solo lectura*', 'Sí', 'No', 'Sí', 'Solo lectura*'),
    ('Administrar cuentas y roles', 'No', 'Sí', 'No', 'No', 'No'),
    ('Bitácora de auditoría', 'No', 'Sí', 'No', 'No', 'No'),
    ('Plantillas / parámetros', 'No', 'Sí', 'No', 'Parcial', 'No'),
], [2.25, .8, .75, .75, .95, 1.2], 8)
para('* El permiso general de factura puede permitir consulta, pero el endpoint de facturas archivadas limita esa consulta a Director Técnico y Coordinadora. Si una cuenta de Secretaría o Gestor no abre el detalle de factura, solicita que el administrador confirme el permiso efectivo de la aplicación.')

h1('2. Recorrido general de un servicio')
table(['Etapa', 'Acción principal', 'Control para avanzar'], [
    ('Cliente', 'Registrar identificación y contacto; verificar correo.', 'Cliente activo y datos correctos.'),
    ('Cotización', 'Seleccionar cliente, servicios, equipo, sitio, tarifa y valores.', 'Revisar precio, vigencia, viáticos, descuento y total.'),
    ('Aprobación', 'Enviar la cotización al cliente y recibir su decisión.', 'Si el correo falla, corregir en Clientes y reintentar.'),
    ('OT y recepción', 'Importar o abrir OT; registrar instrumentos y recepción.', 'Validar sitio, solicitante, serial, ingreso y condiciones IBC.'),
    ('Asignación/calibración', 'Asignar técnico y cargar informe por instrumento.', 'El responsable debe estar asociado a la OT y el PDF correcto.'),
    ('Revisión y firma', 'Revisar, aprobar o devolver el certificado.', 'El permiso y tipo de certificado deben coincidir.'),
    ('Entrega', 'Registrar comprobante y datos de salida; enviar certificados y factura.', 'Certificados aprobados, factura disponible y correos válidos.'),
    ('Consolidado', 'Consultar reportes, certificados históricos o facturas.', 'Usar filtros y descargar registros ya archivados.'),
], [1.35, 3.25, 2.3], 8)

modules = [
('3. Dashboard', 'Pantalla inicial con indicadores, alertas, pendientes y accesos rápidos. El panel resume cotizaciones, OT, facturas y certificados según la cuenta.', ['Selecciona un indicador o aviso para ir al módulo relacionado.', 'Usa el menú lateral si necesitas abrir una pantalla que no aparece como acceso rápido.', 'Revisa los pendientes del día antes de iniciar una operación.'], ['Visible para todos los roles.', 'Los datos operativos pueden estar limitados por los permisos de consulta.'], ['No uses un contador como sustituto de abrir el registro: confirma estado y código dentro del módulo.']),
('4. Clientes y perfil del cliente', 'Registra organizaciones o personas, contactos, identificación, correo, teléfono, dirección y archivo RUT cuando aplique. El perfil reúne cotizaciones, OT, recepciones, certificados, comprobantes y facturas vinculadas.', ['En Clientes, busca primero por nombre o identificación para evitar duplicados.', 'Pulsa Nuevo cliente y completa identificación, razón social/nombre, correo y contacto.', 'Adjunta el RUT en el campo indicado cuando aplique y guarda.', 'Para actualizar, abre Editar, modifica el dato y pulsa Guardar cambios.', 'Para activar o desactivar, utiliza el control de estado; confirma el estado resultante.', 'Abre Ver perfil para consultar historial y documentos relacionados.'], ['Secretaría, Director, Coordinadora y Gestor Comercial pueden crear/editar y consultar.', 'Director y Gestor Comercial pueden activar/desactivar en la definición base.', 'Secretaría y Coordinadora no tienen permiso base para desactivar.', 'Técnico no tiene acceso al módulo.'], ['El correo del cliente se corrige aquí antes de reenviar una cotización.', 'Si hay registros relacionados, actualizar el cliente corrige el dato maestro; algunos correos de certificado/factura se administran en OT.']),
('5. Cotizaciones y tarifas', 'Compone la propuesta comercial. El formulario permite elegir cliente, servicios/instrumentos, ítems, sitio, cantidades, tarifas y valores. El total combina los ítems y los conceptos modificables, incluidos viáticos y descuentos cuando estén habilitados.', ['Abre Cotizaciones y selecciona Nueva cotización.', 'Selecciona un cliente existente; si falta o el correo está errado, corrígelo primero en Clientes.', 'Agrega cada servicio y equipo; comprueba instrumento, tipo de servicio, unidad y sitio.', 'Revisa tarifa vigente, cantidad, precio unitario, viáticos, descuento y total COP.', 'Guarda como borrador mientras falten datos; envía cuando la propuesta esté revisada.', 'Abre el registro enviado para consultar trazabilidad, estados y envíos de correo.', 'Si una recepción cambió instrumentos, abre el aviso/link de cambios de recepción y decide si consolidas o versionas los cambios; asigna los sitios desde Cotizaciones.'], ['Secretaría, Director, Coordinadora y Gestor Comercial crean/edita, aprueban/rechazan, envían y corrigen versiones según permisos.', 'Director, Coordinadora y Gestor Comercial gestionan el catálogo de tarifas; Secretaría no.', 'Técnico no tiene permiso comercial.'], ['Los cambios de tarifa deben tener fecha de vigencia y conservar historial.', 'Si el PDF de la versión nueva todavía no está publicado, espera a que termine su generación antes de reenviar.', 'La acción de reenvío usa el PDF más reciente asociado a la cotización vigente.']),
('6. Seguimiento comercial', 'Lista las cotizaciones que requieren contacto y permite registrar llamadas, correos, reuniones, resultados y próxima fecha de gestión.', ['Filtra o busca la cotización.', 'Abre el detalle y revisa estado y fecha del último contacto.', 'Registra el tipo de gestión, resultado y próxima acción si corresponde.', 'Guarda y verifica que aparezca en el historial.'], ['Comparte el permiso de Cotizaciones: Secretaría, Director, Coordinadora y Gestor Comercial.', 'Técnico no tiene acceso.'], ['Los eventos generados automáticamente por el sistema no se editan ni eliminan como una gestión manual.']),
('7. Recepción de equipos R-CM010', 'Registra el ingreso y la salida de instrumentos, solicitante, entrega/recibe, fechas, accesorios, observaciones y condiciones IBC por equipo. Puede generar el formato de recepción.', ['Pulsa Agregar recepción para un nuevo registro; en ese flujo inicial selecciona el solicitante.', 'Completa cliente, cotización y OT vinculadas, fecha, quien entrega y quien recibe.', 'Agrega una fila por instrumento y registra marca, modelo, serial, código, resolución y accesorios.', 'Responde cada condición IBC de entrada con Sí o No; una opción vacía es una validación pendiente.', 'Completa salida e IBC de salida cuando corresponda.', 'Guarda R-CM010 y revisa si queda como borrador o completo.', 'Genera el acta cuando los datos requeridos estén completos.'], ['Secretaría, Director, Técnico y Coordinadora pueden registrar y generar acta según permisos.', 'Gestor Comercial no tiene permiso base de recepción.'], ['Tras crear un registro, el solicitante puede quedar bloqueado según la regla de sistema; para cambiarlo hay que revisar impacto en OT y cotización.', 'No edites o elimines un instrumento con certificado aprobado; la calibración iniciada también limita la eliminación.', 'La fecha de salida debe mostrarse como fecha, no como serial Excel; confirma el valor visual del formato.']),
('8. Importar OT', 'Inicia o vincula órdenes usando un Excel .xlsx. El flujo estándar extrae los datos de una plantilla reconocida; el inverso obliga a vincular la importación con una cotización vigente del sistema.', ['Abre Importar OT y escoge Flujo estándar o Flujo inverso.', 'Adjunta el Excel .xlsx de la orden. Revisa el nombre y el tipo del archivo.', 'En el flujo estándar, pulsa Siguiente paso (Auto-detectar) y confirma la cotización extraída.', 'En el flujo inverso, busca por código o cliente, selecciona una cotización vigente y continúa.', 'Verifica número de OT, cliente, fecha, cantidad de equipos y relación con cotización.', 'Pulsa Procesar y espera la confirmación del trabajo en cola.'], ['Secretaría, Director, Coordinadora y Gestor Comercial tienen acceso al importador.', 'Técnico no tiene acceso al flujo de importación.'], ['No cargues dos veces durante el procesamiento. Si falta mapeo de plantilla, solicita la configuración a Administración.', 'Comprueba que nombres de instrumentos y unidades coincidan con los del catálogo; revisa el resultado antes de avanzar.']),
('9. Órdenes de Trabajo', 'Concentra datos de servicio, instrumentos, solicitante, dirección, contactos, información de calibración, responsables, observaciones y estado. Permite abrir la vista de una orden y consultar asignaciones/historial.', ['Busca por OT, cliente o cotización usando los filtros disponibles.', 'Abre la orden y verifica que cliente, cotización y recepción correspondan.', 'Revisa datos generales, correo de certificados y correo de factura.', 'Para editar, modifica campos habilitados y guarda; no se permite cambiar instrumento, ítem o tipo de servicio si la regla los protege.', 'En Información de calibración, valida sitio, fecha y hora; selecciona el responsable permitido y confirma que quede vinculado.', 'Añade o actualiza observaciones y guarda.', 'Asigna técnicos por instrumento solo cuando el estado y el rol permitan hacerlo.'], ['Secretaría, Director, Técnico y Coordinadora pueden ver y editar campos permitidos; Gestor puede consultar, cambiar estado y asignar técnico, pero no editar contenido en la configuración base.', 'La asignación requiere permiso y estado compatible; Director, Coordinadora y Gestor lo tienen en el seed.', 'Técnico y Secretaría no asignan.'], ['Ediciones de información operativa pueden versionar la OT; la versión vigente gobierna el documento que se vuelve a enviar.', 'La edición no debe crear, eliminar ni sustituir instrumentos/ítems protegidos.', 'Si el correo de certificados o factura está malo, corrígelo en la sección de OT correspondiente antes del reintento.']),
('10. Calibración e informes', 'Presenta instrumentos asignados y permite que el personal habilitado cargue el PDF de certificado y registre datos técnicos, observaciones o insumos de transporte según el permiso.', ['Busca la OT o instrumento asignado.', 'Abre el registro correcto y valida serie, inventario, servicio y técnico responsable.', 'Adjunta el PDF del certificado correspondiente al instrumento.', 'Guarda y confirma que el estado cambie a pendiente de revisión.', 'Si el revisor lo devuelve, lee el motivo y carga la versión corregida en el mismo flujo.'], ['Director, Técnico y Coordinadora tienen permiso base para adjuntar PDF y registrar insumos.', 'Secretaría y Gestor Comercial no.'], ['No sustituyas el PDF de un certificado ya aprobado o enviado; la interfaz bloquea esas modificaciones.', 'Usa nombres de archivo reconocibles y revisa el instrumento antes de adjuntar.']),
('11. Revisión de certificados', 'Permite abrir el certificado, comprobarlo frente a OT/instrumento y aprobarlo o devolverlo con una observación obligatoria.', ['Filtra los certificados pendientes y abre el registro.', 'Lee el PDF completo y compáralo con OT, instrumento y datos técnicos.', 'Pulsa Aprobar cuando esté correcto y confirma la aprobación.', 'Si hay una corrección, pulsa Rechazar, escribe el motivo concreto y confirma.', 'Tras la carga de una nueva versión, revisa nuevamente el certificado.'], ['Director revisa certificados acreditados; permiso para no acreditados depende de la configuración activa del rol.', 'Coordinadora puede revisar no acreditados; no tiene permiso base para acreditados.', 'Secretaría, Técnico y Gestor Comercial no revisan/aprueban.'], ['Aprobar pasa el certificado a firma o sellado según el proceso configurado.', 'El motivo de rechazo debe identificar el dato que se debe corregir, no solo decir “corregir”.']),
('12. Firma, sello y marca de agua', 'Aplica la firma/sello que corresponda al tipo de certificado y controla plantillas y marca de agua dentro de los permisos de configuración.', ['Desde la vista de certificado aprobado, comprueba tipo acreditado/no acreditado y plantilla asociada.', 'Usa la acción de firma o sellado que corresponda; revisa el PDF resultante.', 'Para cambiar un sello o marca de agua, abre Administración > Configuración del sistema > Sello y marca de agua.', 'Guarda los cambios de configuración y valida una generación de prueba autorizada.'], ['Director tiene permisos base de configuración y firma para certificados acreditados; verifica permiso específico para firma no acreditada.', 'Coordinadora puede firmar/sellar no acreditados en el seed; no acreditados/acreditados son permisos separados.', 'Secretaría, Técnico y Gestor Comercial no administran sellos.'], ['No cambies plantillas/sellos en mitad de una entrega sin comprobar qué versión de documento se genera.']),
('13. Entrega y envío', 'Registra el comprobante de pago y datos de salida, agrupa certificados aprobados y despacha certificados y factura. El correo del certificado y el correo de la factura son destinos separados.', ['Busca y selecciona la OT o cotización del grupo correcto.', 'Completa datos de entrega y salida, persona que recibe, empaque y condiciones IBC.', 'Adjunta el comprobante de pago en un formato admitido y verifica que esté ligado al registro.', 'Confirma que todos los certificados estén aprobados/sellados y que exista PDF de factura archivado.', 'Comprueba CORREO_CERTIFICADO y CORREO_FACTURA en la sección de facturación/contacto de OT.', 'Pulsa Enviar certificados y factura. Espera los estados de cada correo; no repitas el botón a ciegas.', 'Si una entrega falla, corrige el campo de OT y usa Reintentar envíos pendientes.'], ['Secretaría, Director y Coordinadora pueden marcar pago y enviar lotes.', 'Técnico y Gestor Comercial pueden usar vista previa si su permiso está activo; no pueden marcar pagado ni enviar.', 'La vista previa no equivale a despacho.'], ['Certificados y factura se envían en correos separados para permitir recuperación individual.', 'El envío se bloquea si falta comprobante, certificado aprobado, sello pendiente o correo válido.', 'Si la factura no tiene PDF disponible, espera la generación del worker y vuelve a consultar Reportes.']),
('14. Reportes y consolidados', 'Muestra indicadores, reportes históricos, consulta de certificados y facturas archivadas, y tareas de exportación PDF/Excel según permisos.', ['Selecciona el reporte o búsqueda histórica que necesitas.', 'Usa los filtros desplegables de cliente, cotización y OT cuando estén disponibles; los filtros relacionados se acotan entre sí.', 'Para facturas, busca el número o selecciona cliente/cotización/OT y abre el registro archivado.', 'Para certificados históricos, selecciona cliente, cotización u OT y comprueba el certificado correcto.', 'Pulsa Descargar PDF o Exportar y espera el indicador de carga; guarda el archivo cuando termine.'], ['Director, Coordinadora y Gestor Comercial pueden ver el tablero y el consolidado de ventas.', 'Solo Director tiene permiso base para exportación general de base de datos.', 'Consulta de facturas archivadas se limita a Director Técnico y Coordinadora en la ruta del sistema.', 'Secretaría y Técnico no tienen acceso base a reportes.'], ['Una factura archivada se descarga; la consulta no crea otra factura.', 'No interpretes “generando” como fallo: comprueba el estado del trabajo y reintenta la descarga cuando esté archivado.']),
('15. Administración del sistema', 'Administra cuentas, roles, bitácora, plantillas de documentos, sellos y parámetros según permisos. La bitácora permite auditar; no se edita ni elimina desde la aplicación.', ['Gestión de usuarios: busca usuario, crea o edita nombre, correo, rol y estado. Guarda y verifica el resultado.', 'Bitácora: filtra fecha, usuario, rol, acción o módulo; usa Cargar anteriores para consultar páginas previas.', 'Plantillas: selecciona módulo/plantilla, revisa el mapeo y publica la versión aprobada.', 'Sello y marca de agua: revisa documento y configuración; activa solo el sello correcto.', 'Parámetros del sistema: modifica valores numéricos en sus campos de tipo número y guarda.', 'Después de editar un usuario, recuerda que el sistema puede desconectar sus sesiones activas.'], ['Director administra usuarios y roles, consulta bitácora y modifica plantillas, sellos y parámetros.', 'Coordinadora puede configurar plantillas y parámetros, pero no usuarios, roles, bitácora ni sello en el permiso base.', 'Secretaría, Técnico y Gestor Comercial no tienen acceso administrativo.'], ['Crear una cuenta crea una identidad de acceso y el sistema programa un correo de credenciales. Verifica que el correo esté bien escrito antes de guardar.', 'Si el correo de credenciales falla, la cuenta puede quedar creada; corrige el correo del usuario y usa el proceso de recuperación para que la persona reciba un código nuevo. No compartas la contraseña temporal por chat.', 'No elimines usuarios para resolver un error de correo; actualiza dirección/estado y registra la acción.']),
]

for title, purpose, steps, roles, cautions in modules:
    h1(title)
    h2('Qué hace la pantalla')
    para(purpose)
    h2('Cómo completar la tarea')
    numbered(steps)
    h2('Qué puede hacer cada rol')
    bullets(roles)
    h2('Reglas y validaciones')
    bullets(cautions)
    figures = {
        '4. Clientes y perfil del cliente': [
            (1, 'Formulario de registro de cliente', 'figura_04_nuevo_cliente.png', 'Campos principales del formulario; los valores visibles son ejemplos.'),
            (2, 'Acciones al final del formulario', 'figura_04b_acciones_cliente.png', 'Antes de crear, revisa la información y usa Cancelar si detectas un error.'),
        ],
        '5. Cotizaciones y tarifas': [
            (3, 'Inicio de una cotización', 'figura_05_nueva_cotizacion.png', 'Primero se busca y selecciona un cliente registrado.'),
            (4, 'Catálogo de tarifas', 'figura_15_tarifas.png', 'El catálogo permite buscar por equipo, norma o magnitud, filtrar por magnitud y tipo de servicio, consultar historial y revisar precio, acreditación y estado. Importar tarifas inicia un procesamiento; no es una vista previa.'),
        ],
        '7. Recepción de equipos R-CM010': [(5, 'Filtros y acceso a recepción', 'figura_07_recepciones.png', 'Cliente y cotización se pueden combinar para acotar la lista; el ejemplo fue anonimizado.')],
        '8. Importar OT': [(6, 'Flujo de importación de órdenes', 'figura_08_importar_ot.png', 'Selecciona el flujo, carga el archivo admitido y comprueba el resultado antes de continuar.')],
        '9. Órdenes de Trabajo': [(7, 'Tablero de órdenes de trabajo', 'figura_09_ordenes_ot.png', 'La tarjeta permite revisar estado y abrir el detalle; los datos son ficticios.')],
        '10. Calibración e informes': [(8, 'Vista de calibración e informes', 'figura_10_calibracion.png', 'Usa la orden asignada para registrar resultados y asociar documentos.')],
        '14. Reportes y consolidados': [(9, 'Filtros e indicadores de reportes', 'figura_11_reportes.png', 'Las opciones disponibles dependen del rol y de los registros vinculados.')],
        '15. Administración del sistema': [
            (10, 'Gestión de usuarios y navegación administrativa', 'figura_12_administracion.png', 'La gestión de usuarios permite buscar, iniciar la creación de una cuenta y reconocer los roles habilitados; los datos personales se reemplazaron por ejemplos.'),
            (11, 'Bitácora de auditoría', 'figura_13_bitacora.png', 'La bitácora es de solo consulta. Se puede filtrar por usuario/nombre, módulo, rol y fecha, recargar, exportar a Excel y cargar registros anteriores.'),
            (12, 'Parámetros del sistema', 'figura_14_parametros.png', 'Se muestran controles de vencimiento de cotizaciones y respaldo automático. Los valores visibles son los que aparecían en la sesión de captura; deben revisarse antes de cambiarlos.'),
            (13, 'Plantillas de documentos', 'figura_16_plantillas.png', 'La pestaña permite buscar por nombre o descripción y recargar. En la captura no aparecían filas de plantillas; no se inventan resultados.'),
            (14, 'Sellos y marca de agua', 'figura_17_sellos.png', 'El catálogo permite iniciar una plantilla y consultar los sellos registrados. Durante la captura el listado permaneció cargando.'),
        ],
    }
    for number, caption, filename, note in figures.get(title, []):
        add_figure(number, caption, filename, note)
    if title == '5. Cotizaciones y tarifas':
        h2('Pantallas dentro de Cotizaciones')
        table(['Pantalla', 'Para qué sirve', 'Acciones y precauciones'], [
            ('Listado de cotizaciones', 'Buscar y revisar cotizaciones existentes por estado, código o cliente.', 'Abre una fila para consultar detalle; comprueba estado, vigencia, total y versión antes de enviar.'),
            ('Nueva cotización', 'Iniciar una propuesta para un cliente registrado.', 'Selecciona primero el cliente; después incorpora los servicios e instrumentos y asigna los sitios requeridos.'),
            ('Detalle y edición', 'Consultar líneas, precios, descuentos, viáticos, versión y comunicaciones.', 'Guarda borradores mientras falten datos. Envía solo tras revisar destinatario y PDF de la versión vigente.'),
            ('Catálogo de tarifas', 'Consultar y mantener los precios por instrumento/servicio.', 'Busca por equipo, norma o magnitud; filtra magnitud y tipo de servicio; usa Historial para revisar vigencias.'),
            ('Importación de tarifas', 'Procesar una plantilla de Excel para consolidar precios.', 'El botón inicia el trabajo en cola. Espera el resultado y verifica filas, agrupación por unidad, fechas de vigencia y precios antes de usar tarifas nuevas.'),
            ('Nuevo ítem / edición de tarifa', 'Registrar o modificar datos de instrumento, magnitud, norma, precio y acreditación.', 'Revisa vigencia, estado y tipo de servicio. Los cambios deben conservar el historial de precios.'),
            ('Seguimiento comercial', 'Registrar gestiones y próximas acciones sobre una cotización.', 'Consulta el historial del contacto y guarda cada nueva gestión en el registro correspondiente.'),
        ], [1.5, 2.55, 2.85], 8)
        para('Cobertura visual: la Figura 3 muestra el inicio de una cotización y la Figura 4 el catálogo de tarifas. Los formularios secundarios de edición/importación dependen de la acción elegida; el botón Importar tarifas inicia un proceso, por lo que no se pulsa para abrir una pantalla de consulta.', italic=True)
    if title == '15. Administración del sistema':
        h2('Gestión de usuarios: pantallas y tareas')
        table(['Pantalla', 'Qué se consulta o hace', 'Control'], [
            ('Listado de usuarios', 'Buscar por nombre, correo o rol; revisar identidad y datos visibles en la tabla.', 'La tabla puede requerir desplazamiento horizontal para mostrar columnas y acciones restantes.'),
            ('Crear usuario', 'Registrar nombre, correo institucional, rol y estado inicial.', 'Verifica cuidadosamente el correo antes de guardar, porque allí se envían las instrucciones de acceso.'),
            ('Editar usuario', 'Actualizar datos y rol permitido, o cambiar el estado de la cuenta.', 'Guarda y confirma que el cambio aparezca en el listado; una modificación de acceso puede cerrar sesiones.'),
            ('Roles registrados', 'Consultar roles disponibles para asignación.', 'Asigna el rol mínimo necesario y confirma permisos efectivos.'),
        ], [1.35, 3.05, 2.5], 8)
        para('La lista puede ser más ancha que la pantalla. En teléfono, desliza la tabla horizontalmente para leer las columnas adicionales y llegar a las acciones de cada cuenta. En la captura disponible el listado mostraba el nombre y correo; el manual describe también los campos de rol, estado, último acceso y acciones que la tabla ofrece cuando están presentes.', italic=True)
        h2('Bitácora de auditoría')
        para('La bitácora registra acciones del sistema y presenta fecha/hora, usuario y datos de la operación. Sus controles visibles incluyen búsqueda o selección de usuario, filtro por módulo, filtro por rol, fecha específica, exportación a Excel, recarga y carga de registros anteriores. Los registros son inmutables: el usuario administrador no puede editar ni borrar la evidencia desde esta pantalla. Si no aparecen filas, revisa filtros y fecha antes de concluir que no existen registros.')
        h2('Configuración del sistema: pestañas')
        table(['Pestaña', 'Uso', 'Verificación antes de salir'], [
            ('Plantillas de documentos', 'Buscar y abrir plantillas Excel y el editor de mapeo de variables usados por procesos automatizados.', 'Confirma nombre, descripción, campos mapeados y versión publicada. Si la lista tarda o queda vacía, recarga una vez y reporta la plantilla esperada.'),
            ('Sello y marca de agua', 'Consultar el catálogo de sellos y plantillas base y configurar coordenadas de inserción en certificados.', 'Comprueba tipo de certificado, ubicación y marca de agua; no crees una plantilla duplicada para resolver una demora de carga.'),
            ('Parámetros del sistema', 'Definir plazos de vencimiento/seguimiento de cotizaciones y frecuencia/retención de respaldos.', 'Usa los campos numéricos y selector previsto, pulsa Guardar parámetros y verifica el valor al volver a abrir la pestaña.'),
        ], [1.45, 2.75, 2.7], 8)
        para('En la sesión de revisión, la pestaña Plantillas mostró el buscador de nombre/descripción y el botón Recargar, sin filas cargadas. En Sellos y marca de agua apareció “Cargando sellos…”. Por eso el manual explica sus controles y propósito, pero no presenta registros o coordenadas que no llegaron a mostrarse.', italic=True)

h1('16. Casos de uso paso a paso')
h2('Caso 1. La cotización se genera, pero el correo no se envía')
para('Resultado esperado: la cotización y el PDF generado permanecen guardados; el fallo de correo no elimina la cotización ni exige iniciar una nueva.')
numbered([
    'Abre la cotización y revisa el panel Envíos por correo para ver estado y motivo.',
    'Si el destinatario es incorrecto, abre Clientes y corrige el correo del cliente. No escribas un correo alterno en un campo temporal de la cotización.',
    'Vuelve a la misma cotización y pulsa Reintentar. El reintento selecciona el PDF de la versión vigente; si la versión aún se está generando, espera y vuelve a intentar.',
    'Comprueba que el estado pase a enviado y conserva la trazabilidad del intento.',
])
h2('Caso 2. Falla el envío de certificados')
numbered([
    'En Entrega y Envío, identifica el correo de certificados que quedó fallido o pendiente.',
    'Abre Órdenes de Trabajo y corrige el correo de certificados de la OT.',
    'Regresa a Entrega y Envío y pulsa Reintentar envíos pendientes.',
    'Verifica por separado el estado de certificados y el de factura. El que ya fue aceptado no debe volver a enviarse automáticamente.',
])
h2('Caso 3. Falla el envío de factura')
numbered([
    'Corrige CORREO_FACTURA en la sección de facturación de Órdenes de Trabajo.',
    'Verifica en Reportes que el PDF de factura esté archivado. Si sigue en proceso, espera a que el worker termine.',
    'Vuelve al envío y reintenta solo la factura pendiente. Los certificados enviados no se duplican.',
])
h2('Caso 4. El correo del usuario nuevo está mal')
numbered([
    'En Administración > Gestión de usuarios, edita la dirección de correo y guarda.',
    'Comprueba el estado de la cuenta y el aviso de entrega del correo en Notificaciones.',
    'La persona usa Restablecer contraseña desde el login para solicitar un código al correo corregido; el administrador confirma en Notificaciones si el mensaje fue aceptado.',
    'Si no aparece un control de reenvío de credenciales, no crees una segunda cuenta: usa recuperación de contraseña o contacta al administrador del correo.',
])
h2('Caso 5. Estado del correo incierto')
para('Un timeout no siempre significa que el correo no llegó. Si aparece RESULTADO_INCIERTO, consulta el destinatario por un canal permitido y confirma que no lo recibió antes de reintentar. La aplicación solicita esa confirmación para evitar duplicar documentos. Si el estado es ENVIADO, no repitas el mismo despacho.')
h2('Caso 6. La factura no aparece en reportes')
numbered([
    'Confirma que el pago/registro de factura fue guardado.',
    'Revisa que la generación del PDF haya sido programada y verifica su estado en Reportes.',
    'Cuando el documento esté archivado, usa filtros de cliente, cotización u OT para encontrarlo y descargarlo.',
    'Si no hay PDF después de completar la cola, reporta número de factura, OT y fecha al administrador. No registres una factura duplicada.',
])
h2('Caso 7. La OT no muestra responsable, hora o sitio correcto')
numbered([
    'Comprueba que el sitio esté seleccionado en Información de calibración y que el tipo de servicio corresponda.',
    'Elige un responsable disponible y guarda la asignación; revisa que el nombre quede relacionado con el instrumento.',
    'Edita la hora después de seleccionar el sitio y guarda de nuevo; confirma el valor al reabrir la OT.',
    'Si el dato no persiste, registra el código OT y la captura del mensaje para Administración; no dupliques la orden.',
])

h1('17. Estados y mensajes comunes')
table(['Estado o aviso', 'Qué significa', 'Qué hacer'], [
    ('BORRADOR', 'Faltan datos o el registro aún está en preparación.', 'Abre el registro, completa requisitos y vuelve a guardar.'),
    ('ENVIADA', 'La cotización fue remitida o está en el flujo de envío.', 'Consulta respuesta y trazabilidad; si falló el correo, corrige destinatario en Clientes.'),
    ('APROBADA', 'La propuesta fue aceptada.', 'Continúa con la OT vinculada.'),
    ('RECHAZADA', 'La propuesta fue declinada.', 'Lee el motivo; registra seguimiento si corresponde.'),
    ('FALLIDO', 'El servicio de correo rechazó el envío.', 'Corrige la fuente del correo y reintenta el mismo registro.'),
    ('RESULTADO_INCIERTO', 'No se pudo confirmar si el servidor aceptó el correo.', 'Verifica con el destinatario antes de confirmar reintento.'),
    ('PENDIENTE / EN_PROCESO', 'Un worker procesa el envío o PDF.', 'Espera y actualiza estado; no pulses repetidamente.'),
    ('403 / Sin permiso', 'El rol no tiene la acción solicitada.', 'Pide al administrador que revise el permiso específico.'),
    ('PDF no disponible', 'La factura/OT aún no tiene documento archivado.', 'Espera la generación; después busca el documento archivado.'),
], [1.55, 2.25, 3.1], 8)

h1('18. Recomendaciones para proteger la trazabilidad')
bullets([
    'Busca por código de cliente, cotización u OT antes de crear un registro nuevo.',
    'Revisa el correo y el archivo adjunto antes de enviar.',
    'No compartas contraseñas ni capturas con datos personales innecesarios.',
    'No repitas un envío si el estado es incierto; verifica primero la recepción.',
    'Anota módulo, código del registro, acción realizada y texto del aviso al reportar un problema.',
    'Solicita permisos para tu propia cuenta y mantén la bitácora como evidencia de la gestión.',
])

h1('Referencias')
para('Universidad Santiago de Cali. (2026). Backend/prisma/seed.ts [Código fuente: definición de roles y permisos]. Sistema de Gestión del Laboratorio de Metrología USC.', italic=True)
para('Universidad Santiago de Cali. (2026). Frontend/app/dashboard/components/sidebar.tsx [Código fuente: navegación por módulos]. Sistema de Gestión del Laboratorio de Metrología USC.', italic=True)
para('Universidad Santiago de Cali. (2026). Frontend/app/dashboard/module [Código fuente: pantallas operativas]. Sistema de Gestión del Laboratorio de Metrología USC.', italic=True)
para('Universidad Santiago de Cali. (2026). Sistema de Gestión del Laboratorio de Metrología USC [Aplicación web].', italic=True)

# Document metadata
doc.core_properties.title = 'Manual de usuario del sistema de gestión del laboratorio de metrología USC'
doc.core_properties.author = 'Cristian Sánchez Mosquera'
doc.core_properties.subject = 'Guía de operación por pantalla, roles, permisos y recuperación de envíos'
doc.core_properties.keywords = 'Manual de usuario, USC, metrología, APA, permisos, cotización, OT'
doc.save(OUT)
print(OUT)
