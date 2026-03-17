/**
 * Plugin system types for ov CLI.
 *
 * Plugins are TypeScript files in `.overstory/plugins/` that export
 * an OvPlugin default export. They can add subcommands to existing
 * command groups or register new top-level commands.
 */

export interface PluginOption {
	flag: string;
	description: string;
	default?: string;
}

export interface PluginArgument {
	name: string;
	description: string;
	required?: boolean;
}

export interface PluginCommand {
	/** Attach to existing command group (e.g. "spec", "mail"). Omit for top-level. */
	parent?: string;
	/** Subcommand name */
	name: string;
	description: string;
	arguments?: PluginArgument[];
	options?: PluginOption[];
	action: (args: Record<string, string>, ctx: PluginContext) => Promise<void>;
}

export interface PluginContext {
	/** Absolute path to project root (where .overstory/ lives) */
	projectRoot: string;
	/** Read a file relative to project root */
	readFile: (relativePath: string) => Promise<string>;
	/** Execute a shell command and return stdout */
	exec: (command: string) => Promise<string>;
	/** Write a spec file (delegates to ov spec write) */
	writeSpec: (taskId: string, body: string, agent?: string) => Promise<string>;
	/** Log success message */
	success: (label: string, detail: string) => void;
	/** Log error message */
	error: (message: string) => void;
}

export interface OvPlugin {
	name: string;
	version?: string;
	description?: string;
	commands: PluginCommand[];
}
