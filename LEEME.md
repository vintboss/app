# Vintboss

App web (funciona en el iPhone desde Safari) que busca en Gmail los correos
"Etiqueta de envío para…" de Vinted, los ordena por fecha, los separa en
Pantalones / Lotes / Resto y genera PDF de 100×150 mm para la impresora térmica.

- Todo se procesa en el móvil. No hay servidor: los correos no salen del teléfono.
- Solo pide permiso de **lectura** de Gmail.

## Cómo la usa cada persona

1. Abre la dirección de la app en **Safari** del iPhone.
2. Botón **Compartir → Añadir a pantalla de inicio**.
3. Abre la app, **Iniciar sesión con Google** (la primera vez Google avisa de que
   la app "no está verificada": pulsar **Continuar**).
4. Elige **desde cuándo**, **Buscar etiquetas**, revisa la lista y **Crear PDF**.
   En la revisión decides qué PDF salen: lotes sí/no, tus PDF por palabra
   (Pantalones = "pants", Adidas = "adidas"…; se pueden añadir, ordenar y borrar)
   y qué palabras se quitan ("lote"). Cada etiqueta se puede mover a otro PDF
   o quitar a mano con su desplegable. Las opciones se recuerdan en ese móvil.
5. **Imprimir** → elegir la app de la impresora en el menú de compartir.
6. **Marcar como hechas** para que la próxima vez empiece justo después.

### Cuentas de iCloud

La app solo lee Gmail. Para una cuenta de Vinted que recibe los correos en iCloud,
en icloud.com → Mail → Ajustes → **Reglas** crea una regla:
*Si el remitente contiene "vinted" → Reenviar a* tu dirección de Gmail.

## Archivos

- `index.html`, `style.css`, `app.js` – pantalla y lógica.
- `gmail.js` – lectura de Gmail (Google Identity Services + Gmail API).
- `acceso.js` – cuentas de Gmail guardadas (cambiar, añadir, quitar).
- `cuentas.js` – gastos, ventas y resumen.
- `recogidas.js` – paquetes por recoger.
- `actualizar.js` – al abrir, mira `version.json` y se actualiza sola si hay versión nueva. Sube siempre `index.html` y `version.json` con cada cambio.
- `fotos.js`, `fondo-*.jpg`, `Vintboss.shortcut` – fondos nuevos para prendas recortadas con el atajo. Fondos de Poly Haven (CC0).
- `crop.js` – recorte de etiquetas (pdf.js + pdf-lib).
- `config.js` – **ID de cliente de Google** (rellenar al configurar).
- `dev/test.html` – página de prueba del recorte (solo en local).
