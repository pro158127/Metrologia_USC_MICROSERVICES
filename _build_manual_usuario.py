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
BLUE = '000000'
NAVY = '000000'
PALE = 'F2F2F2'
INK = '000000'
GRAY = '000000'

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
        set_cell_text(t.rows[0].cells[i], h, True, '000000', size); shade(t.rows[0].cells[i], 'E6E6E6')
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
    r = p.add_run(title); r.bold = True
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
for line in ['Cristian Sánchez Mosquera', 'Universidad Santiago de Cali', 'Laboratorio de Metrología', '26 de noviembre de 2026']:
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

# Referencia de controles: propósito y resultado de los campos/botones visibles.
# La guía describe cada control desde la interfaz y aclara los botones que escriben.
controlos = {
    '3. Dashboard': [
        ('Indicadores Clientes, Cotizaciones, OT y Facturas', 'Abren o resumen el volumen del trabajo asociado a cada módulo; el número no sustituye abrir el registro.', 'Solo consulta.'),
        ('Tarjetas de pendientes y alertas', 'Señalan órdenes sin responsable, cotizaciones por atender y documentos pendientes; usa el acceso a pendientes para ir al registro.', 'No modifica registros.'),
        ('Actividad reciente y gráficas', 'Resumen de cambios recientes y tendencias del periodo que presenta la pantalla.', 'Solo lectura.'),
        ('Notificaciones (campana)', 'Abre avisos dirigidos a la cuenta y permite revisar su estado.', 'No confundir con un correo enviado.'),
        ('Menú de módulos / perfil / Cerrar sesión', 'Abre los módulos permitidos, opciones de perfil y finaliza la sesión.', 'Cerrar sesión termina el acceso de esta cuenta.'),
    ],
    '4. Clientes y perfil del cliente': [
        ('Buscar por razón social, NIT…', 'Filtra el listado por nombre o identificación.', 'No cambia los datos.'),
        ('Todos / Activos / Inactivos', 'Limita la lista a todos los clientes o al estado seleccionado.', 'Filtro de consulta.'),
        ('Nuevo cliente', 'Abre un formulario para crear un contacto maestro.', 'Crear Cliente persiste el registro; Cancelar cierra sin guardar.'),
        ('Razón Social; NIT/Cédula; Correo Electrónico', 'Identifica al cliente y define el destinatario de cotizaciones. Razón social, identificación y correo son obligatorios.', 'Comprueba el correo antes de guardar.'),
        ('Nombre de Contacto; Teléfono; Ciudad; Tipo de Cliente; Dirección; Observación', 'Datos de contacto, ciudad seleccionada, tipo Natural/Jurídico y notas de atención.', 'La lista de ciudades se elige del selector.'),
        ('Adjuntar Documento RUT', 'Selecciona o arrastra un PDF o imagen del RUT del cliente.', 'Revisa el archivo antes de crear.'),
        ('Ver Perfil', 'Abre los datos maestros y el historial de cotizaciones del cliente; permite filtrar por código y estado.', 'Consulta.'),
        ('Editar', 'Carga el mismo registro en el formulario para corregir sus campos.', 'Guardar cambios escribe la actualización.'),
        ('Activar / Desactivar cliente', 'Cambia el estado del cliente para controlar su uso en nuevas operaciones.', 'Acción solo para Director y Gestor Comercial en la configuración base.'),
        ('Cancelar / Crear Cliente / Guardar cambios', 'Descarta la edición o crea/actualiza el registro.', 'Confirma el resultado en la lista; no hay borrado físico general.'),
    ],
    '5. Cotizaciones y tarifas': [
        ('Buscar cotización…; filtros Todos/BORRADOR/ENVIADA/APROBADA/RECHAZADA/EN_SEGUIMIENTO', 'Busca por código o cliente y restringe el listado por estado.', 'Consulta.'),
        ('Nueva cotización', 'Abre un asistente de dos etapas: seleccionar cliente y completar el formulario.', 'El botón Siguiente se habilita cuando hay cliente seleccionado.'),
        ('Seleccionar cliente / buscador de cliente', 'Busca el cliente registrado que será destinatario y titular de la propuesta.', 'Si el correo está mal, corrígelo en Clientes antes de enviar.'),
        ('Agregar ítems', 'Añade una línea a la propuesta. Cada línea define tipo de servicio, magnitud, instrumento/puntos, lugar de calibración, norma, cantidad y precio unitario.', 'El precio se toma de la tarifa disponible; verifica instrumento y sitio.'),
        ('Tipo de servicio / Magnitud / Equipo o puntos / Lugar / Norma', 'Caracteriza el trabajo ofertado. Las listas posteriores se habilitan según las selecciones previas.', 'Evita combinar una tarifa con un servicio o instrumento diferente.'),
        ('Cantidad / Valor unitario', 'Define unidades cobrables y precio por unidad.', 'Importes en COP; comprueba separadores y subtotal.'),
        ('Descuento comercial', 'Aplica uno de los porcentajes disponibles (0, 10, 15 o 20 %).', 'Revisa el efecto en el total.'),
        ('Viáticos de campo (COP)', 'Registra costos de desplazamiento cuando corresponda.', 'El total incorpora viáticos y descuento.'),
        ('Anterior / Cancelar / Guardar como borrador / Enviar cotización', 'Retrocede, sale sin guardar, conserva una propuesta como borrador o genera y envía la propuesta.', 'Enviar puede producir un PDF y correo; revisa destinatario y estado de envío.'),
        ('Revisar cambios de Recepción / versionar', 'Abre el aviso de diferencias de instrumentos de recepción para decidir qué cambios consolida en la cotización.', 'Confirma los sitios de calibración desde la cotización.'),
        ('Catálogo de tarifas', 'Abre búsqueda de tarifas e historial.', 'La importación de tarifas inicia un proceso inmediatamente; no es una vista previa.'),
        ('Tarifas: buscar, Magnitud y Tipo de servicio', 'Filtran el catálogo por instrumento/norma/magnitud, magnitud o acreditación.', 'Consulta.'),
        ('Ver historial', 'Muestra los precios/vigencias anteriores de una tarifa.', 'Consulta; compara fechas antes de usarla.'),
        ('Nuevo Ítem / Editar', 'Abre instrumento/magnitud, precio, fecha de inicio, fecha final opcional, norma/procedimiento y acreditación.', 'Crear/Guardar actualiza el catálogo y su historial.'),
        ('Desactivar', 'Retira una tarifa de la oferta activa sin borrar el historial.', 'Cambia el estado de la tarifa.'),
        ('Importar tarifas', 'Procesa el archivo/plantilla admitido y actualiza el catálogo según el resultado del importador.', 'La acción es inmediata y puede modificar varias tarifas; espera resultado y revisa filas/vigencias.'),
    ],
    '6. Seguimiento comercial': [
        ('Buscar cotización en seguimiento…', 'Encuentra una cotización que requiere gestión comercial.', 'No modifica el registro.'),
        ('Tarjeta de cotización', 'Muestra código, cliente, valor, fecha de envío/origen; selecciónala para ver el formulario y el historial.', 'Abrir la tarjeta no cambia el estado.'),
        ('Tipo de gestión', 'Clasifica el contacto como llamada, correo, reunión u otro.', 'Elige una categoría antes de registrar.'),
        ('Fecha de gestión', 'Registra cuándo ocurrió el contacto.', 'Usa la fecha efectiva.'),
        ('Descripción de la gestión…', 'Describe lo conversado o la actividad; habilita el botón de registro cuando contiene texto.', 'Obligatoria para registrar.'),
        ('Resultado (opcional)', 'Añade el resultado o acuerdo del contacto.', 'Opcional.'),
        ('Registrar gestión', 'Guarda el nuevo evento manual en el historial.', 'No editar ni eliminar eventos automáticos del sistema.'),
        ('Editar / Eliminar gestión manual', 'Corrige o quita una anotación creada por el usuario cuando la acción está disponible.', 'No aplica a eventos de sistema, que se identifican como solo lectura.'),
    ],
    '7. Recepción de equipos R-CM010': [
        ('Cliente / Número de cotización / Año / Mes / fecha', 'Acotan el listado de recepciones; el número de cotización se relaciona con el cliente elegido.', 'Filtros de consulta.'),
        ('Buscar', 'Busca registros de recepción por el texto indicado.', 'Consulta.'),
        ('Agregar Recepción', 'Abre el formato R-CM010 vacío.', 'Guardar Formato crea el registro; salir con la flecha descarta el borrador.'),
        ('Solicitante', 'Selecciona un cliente registrado en el alta inicial.', 'Después de crear, puede quedar bloqueado para conservar la relación con cotización/OT.'),
        ('Nombre quién entrega / quién recibe / quién empaca', 'Identifica personas que entregan, registran la recepción y preparan el despacho.', 'En un alta nueva, “quién recibe” se propone desde la cuenta que guarda la recepción.'),
        ('Cotización / Orden de Trabajo (asignación automática)', 'Muestra las relaciones que el sistema determina al guardar o aprobar el registro.', 'Campos bloqueados: no se escriben manualmente.'),
        ('Sitio de calibración', 'Indica Laboratorio permanente, Instalaciones del cliente o Interno USC.', 'Debe concordar con el servicio aprobado.'),
        ('Fecha de recepción / Fecha de salida', 'Registra ingreso y entrega del equipo.', 'Selecciona fecha; revisa que el acta muestre una fecha legible.'),
        ('Añadir Instrumento', 'Agrega una fila con instrumento, servicio, técnico, marca, modelo, serial, inventario, resolución, sensor, IBC, estampilla y observaciones.', 'Quitar una fila está condicionado a estado de calibración/certificado.'),
        ('Estado del IBC: E / T / D / A', 'Registra cada condición del instrumento en la recepción y salida mediante las opciones visibles.', 'Completa las condiciones requeridas; no dejes controles vacíos.'),
        ('Accesorios e Inspección / Estado Bueno o Malo', 'Describe lo recibido y marca el estado físico.', 'Describe anomalías en Observaciones.'),
        ('¿Pruebas a equipos de pesaje? / Técnicos asignados', 'Indica si aplica la prueba y refleja responsables asociados a la OT.', 'Los nombres se toman de la asignación; no sustituyas la fuente.'),
        ('Nombre quién recibe el servicio', 'Identifica a la persona que recibe el servicio ya terminado.', 'Completa al cerrar la prestación.'),
        ('Guardar Formato R-CM010 / Generar acta', 'Guarda los datos y genera el documento de recepción cuando esté completo.', 'No guarda si faltan validaciones obligatorias.'),
    ],
    '8. Importar OT': [
        ('Flujo Estándar (Extraer Excel)', 'Lee los datos de la orden de un Excel de OT con formato reconocido.', 'Revisa la cotización detectada antes de procesar.'),
        ('Flujo Inverso (Vincular Manual)', 'Permite vincular manualmente el Excel con una cotización existente.', 'Comprueba cliente y cotización seleccionados.'),
        ('Adjunta OT Excel', 'Selecciona el archivo de orden en formato Excel admitido.', 'No cargues el mismo archivo dos veces mientras procesa.'),
        ('Siguiente paso / Auto-detectar / Procesar', 'Lee, valida y envía la importación a procesamiento; presenta el resultado.', 'Procesar puede crear órdenes; revisa el resumen antes de confirmar.'),
        ('Filtrar N° OT / Filtrar Cliente / fecha / Estado', 'Busca órdenes importadas por número, cliente, fecha o estado.', 'Solo consulta.'),
        ('Ver', 'Abre el detalle de una OT importada.', 'No crea otra orden.'),
    ],
    '9. Órdenes de Trabajo': [
        ('N° OT o cliente…', 'Busca órdenes por número o cliente.', 'Consulta.'),
        ('Cliente / Número de cotización', 'Filtran conjuntamente el tablero; al elegir cliente, las cotizaciones se limitan a ese cliente.', 'Elimina/ajusta el filtro relacionado para ampliar resultados.'),
        ('Tablero / Árbol / Lista', 'Cambia la presentación de órdenes entre columnas de estado, jerarquía y lista.', 'No cambia los registros.'),
        ('Tarjeta de OT', 'Resume código, cliente, responsable, fecha, cantidad de equipos y estado.', 'Ábrela para ver el formulario R-CM05.'),
        ('Habilitar campos / Bloquear Edición', 'Activa o bloquea la edición de los campos autorizados del formulario.', 'Solo modifica al pulsar Consolidar Orden R-CM05.'),
        ('Datos para certificado', 'Incluye razón social, identificación, correo de certificados, fecha límite de facturación, dirección, ciudad y correo de factura.', 'Corrige los dos destinatarios en la OT antes de reintentar cada envío.'),
        ('Información de instrumentos', 'Muestra tipo de servicio e instrumento; permite actualizar fabricante, modelo, serie, inventario, ubicación, puntos, unidad, intervalo, resolución, conformidad, EMP, especificación y regla de decisión.', 'No permite crear, eliminar o cambiar tipo de servicio, instrumento o ítem.'),
        ('Información de calibración', 'Define sitio de calibración y datos de servicio en sitio cuando aplican.', 'Los controles se habilitan según tipo/sitio.'),
        ('Información del solicitante', 'Incluye razón social, NIT, dirección, ciudad, contacto y teléfono vinculados.', 'Comprueba los valores maestros antes de consolidar.'),
        ('No. OT / No. Cotización / Responsable / Fecha / Estado interno', 'Identifica la orden, propuesta, persona a cargo y fecha; el estado interno lo controla el sistema.', 'No cambies manualmente campos bloqueados.'),
        ('Observaciones generales', 'Registra instrucciones o circunstancias para el servicio.', 'Guardar/consolidar envía las observaciones incluidas en el payload.'),
        ('Asignación de técnicos / Guardar asignación', 'Vincula responsables a instrumentos de la OT.', 'Disponible según rol y estado; confirma que el nombre quede asociado.'),
        ('Consolidar Orden R-CM05', 'Guarda la edición permitida y versiona la orden cuando corresponde.', 'Revisa campos y diferencias antes de guardar.'),
    ],
    '10. Calibración e informes': [
        ('Total Asignados / Por Cargar / Devueltos / Procesados', 'Resume la carga de trabajo del técnico.', 'Solo consulta.'),
        ('Buscar por OT… / Buscar por cliente…', 'Filtra los instrumentos asignados.', 'Consulta.'),
        ('Tarjeta de instrumento / estampilla', 'Muestra OT, instrumento, cliente, estado de certificado y archivo cargado.', 'Abre solo el instrumento que corresponde.'),
        ('Adjuntar PDF de certificado', 'Selecciona el informe de calibración del instrumento.', 'Se guarda como pendiente de revisión; revisa la OT y estampilla.'),
        ('Observaciones/insumos de transporte', 'Registra información técnica complementaria si la pantalla la ofrece para el servicio.', 'Completa antes de cargar o enviar el informe.'),
        ('Reemplazar documento', 'Sustituye el PDF cuando el revisor lo devuelve.', 'No altera un certificado aprobado o ya enviado.'),
    ],
    '11. Revisión de certificados': [
        ('Pendientes de revisión', 'Cuenta los documentos que requieren una decisión del revisor.', 'Si marca cero, no hay aprobaciones/rechazos disponibles.'),
        ('Tabla por OT / estampilla / instrumento / cliente / técnico / tipo / fecha', 'Identifica exactamente el PDF y responsable que se revisa.', 'Abre la fila correcta; no decidas solo por el número de OT.'),
        ('Ver PDF / revisar', 'Abre el certificado para comparar instrumento, resultados, OT y tipo de acreditación.', 'Lectura antes de decidir.'),
        ('Aprobar', 'Mueve el certificado al paso de firma/sellado.', 'Confirma que todos los datos y el PDF sean correctos.'),
        ('Rechazar / motivo', 'Devuelve el certificado al técnico con una explicación.', 'El motivo concreto es obligatorio para corregir y reenviar.'),
    ],
    '12. Firma, sello y marca de agua': [
        ('Firmar/Sellar certificado', 'Aplica el sello autorizado al certificado aprobado de acuerdo con su tipo de acreditación.', 'Director: acreditados; Coordinadora: no acreditados en permisos base.'),
        ('Plantillas de documentos: Buscar plantilla / Recargar', 'Busca por nombre y descripción y vuelve a consultar el catálogo.', 'Recargar no crea una versión.'),
        ('Editar Plantilla / Review / Historial', 'Abre el mapeo de campos, previsualiza la plantilla o consulta versiones publicadas.', 'Publicar cambios solo tras validar campos y documento resultante.'),
        ('Crear Nueva Plantilla / Editar Mapeo y Sellos', 'Crea plantilla base o modifica posición del sello y marca de agua.', 'Comprobar acreditación, coordenadas y vista del PDF antes de publicar.'),
    ],
    '13. Entrega y envío': [
        ('Buscar por cliente o cotización…', 'Filtra grupos completos listos para pago y despacho.', 'La bandeja solo muestra cotizaciones con certificados aprobados y pendientes de envío.'),
        ('Cotización / OT Master / Cliente / Correo / Hijas / Fecha', 'Identifica el grupo, orden maestra, destino, órdenes asociadas y fecha.', 'Confirma el destinatario y los certificados antes de abrir el grupo.'),
        ('Comprobante de pago', 'Adjunta evidencia requerida para habilitar el despacho.', 'Se habilita cuando todos los certificados están aprobados.'),
        ('Marcar OT pagada', 'Registra el estado de pago del grupo.', 'Solo roles con permiso de pago.'),
        ('Enviar certificados', 'Adjunta los certificados aprobados y los envía al correo de certificados configurado en OT.', 'El estado de envío es independiente del correo de factura.'),
        ('Enviar factura / Reintentar', 'Envía el PDF de factura archivado al correo de facturación de OT o reintenta el envío pendiente.', 'Corrige el campo correspondiente en OT; no crea ni reemplaza el PDF al reintentar.'),
        ('Vista previa', 'Permite revisar adjuntos antes del despacho.', 'La vista previa no envía el correo.'),
    ],
    '14. Reportes y consolidados': [
        ('Desde / Hasta', 'Delimitan el periodo analizado.', 'Verifica el rango antes de exportar.'),
        ('Tipo de servicio / Cliente / Técnico', 'Filtran tarjetas, gráficas e indicadores.', 'Los desplegables solo contienen opciones asociadas.'),
        ('Exportar PDF / Exportar Excel', 'Generan el reporte del rango y filtros seleccionados.', 'Espera el indicador de progreso antes de repetir.'),
        ('Búsqueda histórica: Cliente / Cotización / Orden OT', 'Encuentra certificados emitidos; al elegir un cliente se acotan cotizaciones y órdenes.', 'Filtros relacionados.'),
        ('Ver PDF + trazabilidad', 'Abre certificado archivado y su historial.', 'Solo consulta.'),
        ('Facturas archivadas: Cliente / Cotización / Orden OT / Número de factura', 'Busca una factura existente con filtros seleccionables relacionados.', 'No genera una factura nueva.'),
        ('Descargar PDF', 'Descarga el documento de factura ya archivado.', 'Si no está listo, espera al worker; el botón muestra progreso durante descarga.'),
    ],
    '15. Administración del sistema': [
        ('Gestión de usuarios: buscar por nombre/correo/rol', 'Filtra las cuentas registradas.', 'Consulta.'),
        ('Nuevo usuario', 'Captura nombre, correo, rol y estado inicial.', 'El correo de credenciales depende del valor digitado; verifica antes de guardar.'),
        ('Editar / Estado / Restablecer contraseña / Eliminar / Restaurar', 'Modifica datos, habilita/deshabilita, reinicia acceso o administra la baja y recuperación.', 'No elimines una cuenta para corregir un correo; edita el dato y revisa la entrega del mensaje.'),
        ('Bitácora: Usuario/Nombre / Módulo / Rol / Fecha', 'Filtra eventos de auditoría por actor, módulo, rol y fecha.', 'La bitácora es inmutable: no hay editar ni borrar.'),
        ('Exportar a Excel / Recargar / Cargar anteriores', 'Descarga la consulta actual, vuelve a pedir los datos o recupera páginas anteriores.', 'El filtro actual determina el resultado.'),
        ('Plantillas: buscar / Recargar / Editar Plantilla / Review / Historial', 'Busca plantillas, inspecciona mapeo, previsualiza y revisa versiones.', 'Confirma que el listado termine de cargar antes de editar.'),
        ('Sellos: Crear Nueva Plantilla / Editar Mapeo y Sellos', 'Administra base de sellos acreditados/no acreditados y coordenadas.', 'No cambies sello a mitad de un envío.'),
        ('Parámetros: días de vencimiento, días a seguimiento, frecuencia y retención', 'Establecen vencimientos de cotizaciones y periodicidad/retención de respaldos.', 'Días y retención aceptan números; frecuencia se elige del selector.'),
        ('Guardar parámetros', 'Guarda la configuración mostrada.', 'Vuelve a abrir la pestaña para confirmar los valores.'),
    ],
}

for title, purpose, steps, roles, cautions in modules:
    h1(title)
    h2('Qué hace la pantalla')
    para(purpose)
    h2('Cómo completar la tarea')
    numbered(steps)
    if title in controlos:
        h2('Campos y botones: qué hace cada uno')
        table(['Control', 'Para qué sirve', 'Resultado o límite'], controlos[title], [1.65, 2.7, 2.15], 8)
    h2('Qué puede hacer cada rol')
    bullets(roles)
    h2('Reglas y validaciones')
    bullets(cautions)
    figures = {
        '3. Dashboard': [
            (1, 'Panel principal, indicadores, alertas y actividad reciente', 'figura_19_dashboard_live.png', 'Captura del Director en la sesión de prueba; muestra indicadores, certificados pendientes, alertas y actividad. Los datos pueden variar por fecha y ambiente.'),
        ],
        '4. Clientes y perfil del cliente': [
            (2, 'Formulario de registro de cliente', 'figura_04_nuevo_cliente.png', 'Campos principales del formulario; los valores visibles son ejemplos.'),
            (3, 'Acciones al final del formulario', 'figura_04b_acciones_cliente.png', 'Antes de crear, revisa la información y usa Cancelar si detectas un error.'),
        ],
        '5. Cotizaciones y tarifas': [
            (4, 'Inicio de una cotización', 'figura_05_nueva_cotizacion.png', 'Primero se busca y selecciona un cliente registrado.'),
            (5, 'Catálogo de tarifas', 'figura_15_tarifas.png', 'El catálogo permite buscar por equipo, norma o magnitud, filtrar por magnitud y tipo de servicio, consultar historial y revisar precio, acreditación y estado. Importar tarifas inicia un procesamiento; no es una vista previa.'),
        ],
        '6. Seguimiento comercial': [(6, 'Búsqueda de cotización en seguimiento', 'figura_20_seguimiento_live.png', 'La bandeja de prueba tiene una cotización disponible; los nombres y registros dependen del ambiente.')],
        '7. Recepción de equipos R-CM010': [
            (7, 'Filtros y acceso a recepción', 'figura_07_recepciones.png', 'Cliente y cotización se pueden combinar para acotar la lista; el ejemplo fue anonimizado.'),
            (8, 'Formato R-CM010 para una recepción nueva', 'figura_23_recepcion_formulario_live.png', 'Captura en blanco: solicitante, sitio, fechas y estructura de instrumentos. No se guardó el formulario de prueba.'),
        ],
        '8. Importar OT': [(9, 'Flujo de importación de órdenes', 'figura_08_importar_ot.png', 'Selecciona el flujo, carga el archivo admitido y comprueba el resultado antes de continuar.')],
        '9. Órdenes de Trabajo': [(10, 'Tablero de órdenes de trabajo', 'figura_09_ordenes_ot.png', 'La tarjeta permite revisar estado y abrir el detalle; los datos son ficticios.')],
        '10. Calibración e informes': [(11, 'Vista de calibración e informes', 'figura_10_calibracion.png', 'Usa la orden asignada para registrar resultados y asociar documentos.')],
        '11. Revisión de certificados': [(12, 'Bandeja de revisión de certificados', 'figura_21_revision_certificados_live.png', 'La sesión no tenía certificados pendientes; por ello no se pudo verificar una acción de aprobar o rechazar en vivo.')],
        '13. Entrega y envío': [(13, 'Bandeja de entrega y envío', 'figura_22_entrega_envio_live.png', 'La sesión no tenía cotizaciones listas para despacho; el comprobante se habilita cuando todos los certificados están aprobados.')],
        '14. Reportes y consolidados': [(14, 'Filtros e indicadores de reportes', 'figura_11_reportes.png', 'Las opciones disponibles dependen del rol y de los registros vinculados.')],
        '15. Administración del sistema': [
            (15, 'Gestión de usuarios y navegación administrativa', 'figura_12_administracion.png', 'La gestión de usuarios permite buscar, iniciar la creación de una cuenta y reconocer los roles habilitados; los datos personales se reemplazaron por ejemplos.'),
            (16, 'Bitácora de auditoría', 'figura_13_bitacora.png', 'La bitácora es de solo consulta. Se puede filtrar por usuario/nombre, módulo, rol y fecha, recargar, exportar a Excel y cargar registros anteriores.'),
            (17, 'Parámetros del sistema', 'figura_25_parametros_live.png', 'Captura en vivo de vencimientos de cotización y parámetros de respaldo. Los valores son de solo lectura en esta guía; no se modificaron.'),
            (18, 'Plantillas de documentos', 'figura_24_plantillas_live.png', 'Captura en vivo del catálogo cargado, con búsqueda, recarga, edición, revisión e historial de plantillas R-CM010, R-CM005 y R-CM003.'),
            (19, 'Sellos y marca de agua', 'figura_26_sellos_live.png', 'Captura en vivo de los sellos acreditado y no acreditado; cada tarjeta muestra estado del documento, cantidad de sellos/marcas y acciones de edición.'),
        ],
    }
    for number, caption, filename, note in figures.get(title, []):
        add_figure(number, caption, filename, note)
    if title == '12. Firma, sello y marca de agua':
        para('La revisión en vivo de esta sesión no tenía certificados pendientes, así que no fue posible validar botones de firma/sellado sobre un registro. La pantalla de configuración de sellos acreditado y no acreditado se documenta en la Figura 19; verifica el tipo y el PDF antes de aplicar una firma autorizada.')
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
        para('En la revisión en vivo, Bitácora cargó registros y presentó filtros de usuario, módulo, rol y fecha, además de Exportar a Excel y Recargar. La bitácora es inmutable. La pestaña Plantillas presentó las plantillas R-CM010, R-CM005 y R-CM003, con acciones de edición, revisión e historial; el catálogo de sellos presentó los sellos acreditado/no acreditado. La disponibilidad de registros puede variar por ambiente y permiso.', italic=True)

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

h1('18. Matriz de acciones CRUD por módulo')
para('La matriz identifica las acciones de crear, consultar, actualizar y eliminar según los permisos definidos por rol y los controles visibles en el código de las pantallas. “—” significa que la acción no está concedida en la configuración base. “Cond.” significa que depende del estado del registro o de una autorización adicional. Las acciones especiales (aprobar, firmar, enviar y exportar) se describen después de la matriz. No todos los módulos permiten eliminación: cuando el sistema no ofrece borrar, el registro conserva trazabilidad o se desactiva.', bold_lead='La matriz identifica las acciones de crear, consultar, actualizar y eliminar')
para('Abreviaturas: C = crear; R = consultar; U = actualizar; D = eliminar. Roles: Dir. = Director Técnico; Sec. = Secretaría; Téc. = Técnico; Coord. = Coordinadora; GC = Gestor Comercial.')
table(['Módulo / objeto', 'Dir.', 'Sec.', 'Téc.', 'Coord.', 'GC'], [
    ('Dashboard e indicadores', 'R', 'R*', 'R*', 'R', 'R'),
    ('Clientes', 'CRU; estado', 'CRU', '—', 'CRU', 'CRU; estado'),
    ('Cotizaciones', 'CRU', 'CRU', '—', 'CRU', 'CRU'),
    ('Catálogo e historial de tarifas', 'CRU', 'R*', '—', 'CRU', 'CRU'),
    ('Seguimiento comercial', 'CRU; D*', 'CRU; D*', '—', 'CRU; D*', 'CRU; D*'),
    ('Importación OT', 'C/R', 'C/R', '—', 'C/R', 'C/R'),
    ('Recepciones e instrumentos', 'CRU*', 'CRU*', 'CRU*', 'CRU*', '—'),
    ('Órdenes de trabajo', 'CRU*', 'CRU*', 'CRU*', 'CRU*', 'R; estado/asignar'),
    ('Calibración e informes', 'CRU*', '—', 'CRU*', 'CRU*', '—'),
    ('Revisión de certificados', 'R/U*', '—', '—', 'R/U*', '—'),
    ('Firma y sellado', 'U*', '—', '—', 'U*', '—'),
    ('Entrega y envío', 'CRU*', 'CRU*', 'R*', 'CRU*', 'R*'),
    ('Reportes y documentos archivados', 'R; exportar', '—*', '—', 'R', 'R'),
    ('Gestión de usuarios', 'CRU; baja/restaurar', '—', '—', '—', '—'),
    ('Bitácora de auditoría', 'R', '—', '—', '—', '—'),
    ('Plantillas de documentos', 'CRU*', '—', '—', 'CRU*', '—'),
    ('Sellos y marca de agua', 'CRU*', '—', '—', '—', '—'),
    ('Parámetros del sistema', 'RU', '—', '—', 'RU', '—'),
], [2.45, .8, .8, .8, .8, .8], 8)
bullets([
    'La eliminación física no está disponible de forma general en clientes, cotizaciones, OT, recepciones, certificados, entregas, reportes ni bitácora. Los cambios de estado y las versiones conservan la trazabilidad.',
    'Clientes: el Director y Gestor Comercial pueden activar/desactivar; Secretaría y Coordinadora pueden crear/consultar/editar, pero no cambiar el estado en la configuración base.',
    'Tarifas: Secretaría puede consultar; Director, Coordinadora y Gestor Comercial administran el catálogo. El historial de tarifas se consulta para verificar vigencias.',
    'Recepción: Gestor Comercial no tiene permiso. En los demás roles, quitar una fila de instrumento depende de que el certificado no esté aprobado y de que la calibración no haya iniciado.',
    'OT: el permiso de edición no autoriza cambiar tipo de servicio, instrumento ni ítem, ni añadir o borrar instrumentos. El Gestor Comercial consulta, cambia estado y asigna técnico, pero no edita el contenido de la orden.',
    'Calibración: Director, Técnico y Coordinadora adjuntan/reemplazan informes según estado. Una vez aprobado o enviado, el documento queda protegido.',
    'Revisión: Director tiene permiso de aprobar/rechazar ambos tipos en el seed; Coordinadora solo los no acreditados. Aprobar/rechazar actualiza estado y no crea ni elimina el certificado.',
    'Firma: Director puede firmar/sellar certificados acreditados; Coordinadora puede hacerlo para no acreditados. La configuración base no concede al Director firma de no acreditados.',
    'Entrega: Técnico y Gestor Comercial tienen vista previa, sin marcar pago ni enviar lotes. Secretaría, Director y Coordinadora pueden completar envío y pago.',
    'Reportes: Director, Coordinadora y Gestor Comercial consultan indicadores/consolidados; solo Director tiene exportación general de base de datos. Facturas archivadas se consultan según permiso de facturas y reglas del endpoint.',
    'Administración: únicamente Director gestiona cuentas y bitácora. Coordinadora puede configurar plantillas y parámetros; los sellos quedan restringidos al permiso independiente de firma/configuración.',
])
para('Base de esta matriz: permisos por defecto del seed y controles de interfaz inspeccionados en el código. El rol efectivo de una cuenta puede haber sido personalizado por Administración; confirma el permiso y estado actual en la sesión antes de concluir que una acción está habilitada.', italic=True)

h1('19. Recomendaciones para proteger la trazabilidad')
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
