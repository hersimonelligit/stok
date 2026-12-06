# 🛒 Mi Despensa

App para llevar el inventario de la compra de la casa, con un **bot de WhatsApp**.

- Los productos se **ordenan solos en su categoría** (lácteos, limpieza, verduras…).
- Avisa qué productos **no tienen stock** y cuáles quedan pocos.
- Diseño "vidrio" con animaciones suaves, pensado para el celular.
- Varias personas comparten la misma lista, que se actualiza sola.
- **Gratis**: sin cuentas, sin servicios de pago. Los datos se guardan en un archivo
  en tu propio equipo (`datos/despensa.db`).

## 🤖 Bot de WhatsApp

Escríbele al número vinculado (o a ti mismo, en el chat "Tú"):

| Mensaje | Qué hace |
|---|---|
| `agrega leche` | Agrega 1 leche en **Lácteos y huevos** |
| `agrega 2 leches, pan y 1 kg de manzanas` | Agrega varios productos a la vez, cada uno en su categoría |
| `agrega una docena de huevos` | Entiende cantidades en palabras y unidades (kg, L, paquetes, latas…) |
| `dame lista` | Lista de lo que **ya no tiene stock** (y lo que queda poco) |
| `ayuda` | Muestra los comandos |

Si el producto ya existe, la cantidad se **suma** a la que había. Para descontar
unidades se usan los botones **− / +** de la app.

> ⚠️ **Importante:** el bot se conecta a WhatsApp como un "dispositivo vinculado"
> (igual que WhatsApp Web), usando la librería no oficial
> [Baileys](https://github.com/WhiskeySockets/Baileys). Va contra las condiciones de
> uso de WhatsApp y **ese número podría ser bloqueado**. Se recomienda usar un
> **número secundario** (otro chip). Úsalo bajo tu propia responsabilidad.

---

## 📱 Instalación en un celular Android (Termux)

Todo funciona dentro del propio celular.

1. Instala **Termux** desde [F-Droid](https://f-droid.org/packages/com.termux/)
   (la versión de Play Store está desactualizada).
2. Abre Termux y escribe:

   ```bash
   pkg update -y && pkg install -y python nodejs git
   git clone https://github.com/TU_USUARIO/mi-despensa.git
   cd mi-despensa
   bash iniciar.sh --codigo 5491122334455
   ```

   Cambia `5491122334455` por **el número de WhatsApp que usará el bot**, con
   código de país, sin `+` ni espacios. La primera vez tarda unos minutos en instalar.
3. Aparecerá un **código de 8 letras**. En WhatsApp ve a
   **Ajustes → Dispositivos vinculados → Vincular dispositivo →
   Vincular con número de teléfono** y escríbelo.
4. Abre **http://localhost:8080** en el navegador del celular. En el menú del
   navegador elige **"Agregar a pantalla de inicio"** para tenerla como una app.

Las próximas veces basta con abrir Termux y escribir:

```bash
cd mi-despensa && bash iniciar.sh
```

> Para que Android no la cierre: deja Termux abierto en segundo plano y quítale la
> "optimización de batería" en los ajustes de Android.

## 💻 Instalación en una PC con Windows

1. Instala gratis:
   - [Python](https://www.python.org/downloads/) (marca **"Add python.exe to PATH"**)
   - [Node.js](https://nodejs.org) (versión LTS), solo si quieres el bot
   - [Git](https://git-scm.com/download/win), lo usa el instalador del bot
2. Descarga este proyecto (**Code → Download ZIP**) y descomprímelo.
3. Doble clic en **`INICIAR.bat`**. Se abren dos ventanas:
   - **Mi Despensa**: muestra la dirección para abrir la app.
   - **Bot de WhatsApp**: muestra un **QR**. Escanéalo desde WhatsApp en
     **Ajustes → Dispositivos vinculados → Vincular dispositivo**.
4. Si Windows pregunta por el **Firewall**, elige **Permitir** en redes privadas.

En Linux o macOS: `bash iniciar.sh`.

## 👨‍👩‍👧 Usarla entre varias personas

- **La app:** desde otros celulares conectados al **mismo WiFi**, abre la dirección
  que aparece al iniciar (por ejemplo `http://192.168.1.35:8080`). En Android con
  Termux, la IP del celular está en *Ajustes → Wi-Fi → (tu red) → Dirección IP*.
- **El bot:** el dueño del número puede usarlo escribiéndose a sí mismo. Las demás
  personas le escriben al número del bot y la primera vez envían:

  ```
  clave 1234
  ```

  La clave aparece en la ventana del bot al iniciar (y se guarda en
  `bot/datos/config.json`). El bot solo responde a mensajes que empiezan por
  `agrega`, `dame lista`, `lista` o `ayuda`: las conversaciones normales no se tocan.

## 🔒 Privacidad

- La lista de productos se guarda solo en tu equipo (`datos/despensa.db`).
- La sesión de WhatsApp se guarda en `bot/datos/sesion/`. **No compartas esa
  carpeta**: da acceso a tu WhatsApp. Para desvincular el bot, ciérralo desde
  *WhatsApp → Dispositivos vinculados*.
- Los mensajes con el bot viajan por WhatsApp como cualquier otro mensaje.

## 🧩 Estructura

```
servidor.py        Servidor de la app + base de datos SQLite (solo biblioteca estándar de Python)
public/            La app web (HTML, CSS, JS)
  categories.js    Palabras clave de cada categoría (puedes añadir más)
bot/               Bot de WhatsApp (Node.js + Baileys)
  acciones.js      Comandos: agrega, dame lista, ayuda
  interprete.js    Entiende cantidades, unidades y listas en español
INICIAR.bat        Arranque en Windows
iniciar.sh         Arranque en Android (Termux), Linux y macOS
```

## ❓ Problemas comunes

| Problema | Solución |
|---|---|
| El bot dice "No puedo conectar con la app" | La app (`servidor.py`) tiene que estar encendida. Usa `INICIAR.bat` / `iniciar.sh`. |
| El QR o el código caducó | Cierra el bot y vuelve a abrirlo: genera uno nuevo. |
| "Se cerró la sesión" | Se desvinculó desde el celular: vuelve a vincular. |
| Los otros celulares no abren la app | Deben estar en el mismo WiFi y usar la IP que muestra la ventana, no `localhost`. Revisa el Firewall. |
| Un producto cayó en la categoría equivocada | Tócalo en la app para cambiarle la categoría, o añade la palabra en `public/categories.js`. |
