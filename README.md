# Asistente TFT (overlay)

Ventana flotante que se queda encima de Teamfight Tactics, con:

- **Objetos**: marca los componentes que tienes en el banco y te dice qué puedes fabricar, cuál es el mejor reparto y te muestra la tabla de recetas del set.
- **Composición**: planificador de tablero con rasgos activos, niveles de rasgo y sugerencias de campeones que completan rasgos.
- **Rasgos**: todos los rasgos del set con sus valores y campeones.
- **Perfil** (API de Riot): rango, últimas partidas, puesto medio, % de top 4 y qué rasgos y campeones te funcionan mejor. Clic en una partida para ver tu tablero final.

Los datos del set se descargan de CommunityDragon y se actualizan solos con cada parche. La app usa el set más nuevo disponible; puedes cambiarlo en Ajustes, o pasarte a la rama PBE. Si tus partidas son de otro set, la pestaña Perfil te avisa.

## Requisitos

- Windows 10/11 (también funciona en macOS/Linux), Node.js 22 o posterior.
- El juego en **modo ventana sin bordes**: en pantalla completa exclusiva Windows no deja dibujar encima.

## Uso

```bash
npm install
npm start
```

Crear un ejecutable portable de Windows (`dist/`):

```bash
npm run dist
```

| Atajo | Acción |
| --- | --- |
| `Ctrl+Shift+T` | Mostrar u ocultar el overlay |
| `Ctrl+Shift+X` | Modo fantasma: los clics pasan al juego |

Arrastra la barra superior para mover la ventana; la opacidad se ajusta en Ajustes.

## API de Riot

1. Entra en https://developer.riotgames.com con tu cuenta de Riot y copia la *Development API Key* (caduca cada 24 h). Para uso continuado, registra un producto y solicita una *Personal API Key*.
2. En la pestaña **Perfil → Configurar**, escribe tu Riot ID (`Nombre#TAG`), tu región y la clave.

La clave se guarda cifrada con el almacén del sistema (`safeStorage`) y solo la usa el proceso principal; la interfaz nunca la ve. Las partidas descargadas se guardan en caché para no gastar peticiones.

La API de Riot da datos de partidas **terminadas**, no de la partida en curso. Por las políticas de Riot, la app no lee la memoria del juego ni automatiza decisiones: solo muestra información a la que ya tienes acceso.

## Estructura

```
src/main.js          proceso principal: ventana overlay, atajos, caché, IPC
src/preload.js       puente seguro entre la ventana y el proceso principal
src/riot.js          cliente de la API de Riot (cuenta, liga, partidas)
src/core.js          lógica pura: normaliza datos del set, recetas, rasgos, estadísticas
src/renderer/        interfaz (HTML/CSS/JS sin compilación)
test/                tests (npm test)
```

Tests con datos reales de un set:

```bash
curl -o /tmp/es_es.json https://raw.communitydragon.org/latest/cdragon/tft/es_es.json
CDRAGON_JSON=/tmp/es_es.json npm test
```

*TFT Overlay no está respaldado por Riot Games y no refleja las opiniones de Riot Games ni de nadie que participe oficialmente en la producción o gestión de sus propiedades.*
