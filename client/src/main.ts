import { startGame } from './game.ts';
import { initTheme } from './ui/themes.ts';

// El tema se aplica antes que nada para que no haya un destello con los colores de arranque.
initTheme();
startGame();
