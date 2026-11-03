// Comandos "/" de Claude Code para el menú del campo de mensaje. Los integrados son una lista fija (puede diferir un poco
// según la versión de Claude Code que uses); los tuyos (carpeta commands/ y skills/) se leen del disco en el servidor.

export interface SlashCommand {
  /** Sin la barra inicial: `compact`, `mi-carpeta:mi-comando`. */
  name: string;
  description: string;
  descriptionZh?: string;
  source: 'builtin' | 'user' | 'project' | 'skill';
}

const b = (name: string, description: string, descriptionZh: string): SlashCommand => ({ name, description, descriptionZh, source: 'builtin' });

export const BUILTIN_COMMANDS: SlashCommand[] = [
  b('add-dir', 'Añade otra carpeta de trabajo a la sesión', '为会话添加另一个工作文件夹'),
  b('agents', 'Gestiona los subagentes', '管理子智能体'),
  b('clear', 'Empieza una conversación nueva (borra el contexto)', '开始新对话（清空上下文）'),
  b('compact', 'Resume la conversación para liberar contexto', '压缩对话以释放上下文'),
  b('config', 'Abre los ajustes de Claude Code', '打开 Claude Code 设置'),
  b('context', 'Muestra cuánto contexto se está usando', '显示上下文使用情况'),
  b('cost', 'Muestra el consumo de tokens de la sesión', '显示本次会话的令牌消耗'),
  b('doctor', 'Diagnostica la instalación de Claude Code', '诊断 Claude Code 安装'),
  b('exit', 'Cierra Claude Code', '退出 Claude Code'),
  b('export', 'Exporta la conversación a un archivo', '将对话导出为文件'),
  b('help', 'Muestra la ayuda y los comandos', '显示帮助和命令'),
  b('hooks', 'Gestiona los hooks', '管理钩子（hooks）'),
  b('ide', 'Conecta con un editor (IDE)', '连接编辑器（IDE）'),
  b('init', 'Crea un CLAUDE.md para este proyecto', '为本项目创建 CLAUDE.md'),
  b('login', 'Inicia sesión con tu cuenta', '登录账户'),
  b('logout', 'Cierra la sesión de tu cuenta', '退出账户'),
  b('mcp', 'Gestiona los servidores MCP', '管理 MCP 服务器'),
  b('memory', 'Edita los archivos de memoria (CLAUDE.md)', '编辑记忆文件（CLAUDE.md）'),
  b('model', 'Cambia el modelo', '切换模型'),
  b('permissions', 'Gestiona los permisos de herramientas', '管理工具权限'),
  b('plugin', 'Gestiona los plugins', '管理插件'),
  b('pr-comments', 'Muestra los comentarios de un pull request', '查看拉取请求的评论'),
  b('resume', 'Retoma una conversación anterior', '继续之前的对话'),
  b('review', 'Revisa un pull request', '审查拉取请求'),
  b('rewind', 'Vuelve a un punto anterior de la conversación', '回退到对话的先前节点'),
  b('security-review', 'Revisa la seguridad de los cambios pendientes', '对待提交的更改做安全审查'),
  b('status', 'Muestra versión, cuenta y estado', '显示版本、账户和状态'),
  b('terminal-setup', 'Configura la terminal (Shift+Enter, etc.)', '配置终端（Shift+回车等）'),
  b('theme', 'Cambia el tema de color', '更改颜色主题'),
  b('todos', 'Muestra la lista de tareas', '显示待办列表'),
  b('usage', 'Muestra los límites de uso del plan', '显示套餐用量限制'),
  b('vim', 'Activa o desactiva el modo Vim', '开启或关闭 Vim 模式'),
];
