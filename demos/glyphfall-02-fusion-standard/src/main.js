// Browser entry point delegates startup and render-loop ownership to the app.
import { startDemo } from './app/startup.js';

startDemo().catch((error) => console.error(error));
