# 🛒 Mi Despensa

**App para celular** que lleva el inventario de la compra de la casa.

- Escribes "leche", "detergente" o "manzanas" y cada producto **se ordena solo en su categoría**.
- Avisa qué productos **no tienen stock** y cuáles quedan pocos.
- **Varios celulares comparten la misma lista**: se vinculan una vez con un QR y
  después se sincronizan solos.
- Funciona **sin internet** (los cambios se sincronizan al volver la conexión).
- **Gratis**, sin cuentas ni registros. Diseño "vidrio" con animaciones suaves.

## 📲 Instalar (1 minuto)

Abre este enlace en el celular:

### 👉 https://hersimonelligit.github.io/stok/

**Android (Chrome)**
1. Abre el enlace.
2. Toca el botón **📲** de la app, o el menú **⋮** → **Instalar app** / **Agregar a la pantalla principal**.
3. Listo: aparece el ícono 🛒 **Despensa** junto a tus otras apps.

**iPhone (Safari)**
1. Abre el enlace **en Safari**.
2. Toca **Compartir** (el cuadrado con la flecha ⬆️) → **Agregar a inicio** → **Agregar**.
3. Listo: abre la app desde el ícono 🛒 **Despensa**.

## 🔗 Compartir la lista con otros celulares

En el **primer celular**:
1. Abre la app y toca **🔗** (arriba a la derecha).
2. Toca **"Compartir mi lista (mostrar QR)"**.

En **cada celular que se quiera sumar** (con la app ya instalada):

- **Android:** escanea el QR con la **cámara**, abre el enlace y acepta.
- **iPhone:** abre la app → **🔗** → escribe el **código** que aparece debajo del QR
  (por ejemplo `ABCDE-23456`) → **Unirme**.
  *(En iPhone la app instalada no comparte datos con Safari, por eso se usa el código.)*
- También puedes tocar **"📤 Enviar enlace"** y mandarlo por WhatsApp.

A partir de ahí, lo que cambia uno aparece en los demás en unos segundos. Si un celular
estaba cerrado, se pone al día la próxima vez que se abra mientras otro también esté abierto.

## ✍️ Cómo se usa

| Quieres… | Haz esto |
|---|---|
| Agregar un producto | Escribe el nombre, la cantidad y toca **Agregar**. La categoría se elige sola. |
| Sumar o restar | Botones **−** y **+** de cada producto. |
| Que te avise | **"Avisar si quedan ≤"**: con esa cantidad aparece *Quedan pocos*; en 0, *Sin stock*. |
| Ver qué comprar | Arriba aparece **"Hay que reponer"**; **📋 Copiar lista** la comparte por WhatsApp. |
| Editar o borrar | Toca el **nombre** del producto. |
| Avisos en el celular | Toca **🔔** (con la app abierta). |

## 🔒 Privacidad

- La lista se guarda **en cada celular**. No hay un servidor con tus datos.
- Entre celulares vinculados la lista viaja **directa y cifrada** (WebRTC).
  Para que los celulares se encuentren se usan servidores públicos gratuitos
  ([Nostr](https://nostr.com)), que solo ven datos cifrados de conexión, nunca la lista.
- El código de vinculación es la llave de tu lista: compártelo solo con tu familia.
  Para dejar de compartir: **🔗 → Desvincular**.

## ❓ Problemas comunes

| Problema | Solución |
|---|---|
| Dice *"Vinculado · esperando otros dispositivos"* | La sincronización ocurre cuando **dos celulares tienen la app abierta a la vez** y con internet. |
| No sincroniza en una red concreta | Algunas redes (de empresa o con datos móviles muy restringidos) bloquean las conexiones directas. Prueba con otro WiFi o con datos. |
| En iPhone no se vinculó al escanear el QR | Usa el **código** dentro de la app (🔗 → "¿Te pasaron un código?"). |
| Un producto cayó en la categoría equivocada | Tócalo y cámbiale la categoría. |
| Borré la app y perdí la lista | Si había otro celular vinculado, vuelve a instalar, únete con el código y se recupera. |

---

<details>
<summary>🛠️ Para desarrolladores</summary>

App web estática (PWA), sin compilación:

```
index.html        Interfaz
styles.css        Estilos (glassmorphism, animaciones)
app.js            Lógica, almacenamiento local y sincronización
categories.js     Palabras clave de cada categoría (se pueden añadir más)
sw.js             Service worker: instalación y uso sin internet
manifest.json     Datos de la app instalable
icons/            Íconos
vendor/p2p.js     trystero@0.27.0 + qrcode-generator@2.0.4 (MIT), empaquetados con esbuild
```

**Probar en local:** `python -m http.server 8080` y abre `http://localhost:8080`.
Para simular otro dispositivo en el mismo navegador añade `?perfil=b` a la URL.

**Sincronización:** cada producto tiene un id derivado de su nombre y una marca de tiempo;
al conectarse, los dispositivos intercambian su lista y gana el cambio más reciente
(los borrados se propagan como marcas que se eliminan a los 60 días).

**Publicar cambios:** sube `VERSION` en `sw.js` para que los celulares descarguen la nueva versión.

</details>
