/**
 * Plugin loader for ov CLI.
 *
 * Discovers and registers plugins from:
 *   1. .overstory/plugins/*.ts  (project-local)
 *   2. ~/.overstory/plugins/*.ts (user-global)
 *
 * Plugins are loaded after all built-in commands are registered,
 * so they can extend existing command groups (e.g. `ov spec generate`).
 */

import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";
import type { Command } from "commander";
import type { OvPlugin, PluginContext } from "./types.ts";
import { writeSpec } from "../commands/spec.ts";
import { printSuccess } from "../logging/color.ts";

/**
 * Build a PluginContext for the given project root.
 */
function buildContext(projectRoot: string): PluginContext {
	return {
		projectRoot,

		async readFile(relativePath: string): Promise<string> {
			const fullPath = join(projectRoot, relativePath);
			return await Bun.file(fullPath).text();
		},

		async exec(command: string): Promise<string> {
			const proc = Bun.spawn(["sh", "-c", command], {
				cwd: projectRoot,
				stdout: "pipe",
				stderr: "pipe",
			});
			const stdout = await new Response(proc.stdout).text();
			const exitCode = await proc.exited;
			if (exitCode !== 0) {
				const stderr = await new Response(proc.stderr).text();
				throw new Error(`Command failed (exit ${exitCode}): ${command}\n${stderr}`);
			}
			return stdout.trim();
		},

		async writeSpec(taskId: string, body: string, agent?: string): Promise<string> {
			return await writeSpec(projectRoot, taskId, body, agent);
		},

		success(label: string, detail: string): void {
			printSuccess(label, detail);
		},

		error(message: string): void {
			console.error(`error: ${message}`);
		},
	};
}

/**
 * Load a single plugin file and return the plugin definition.
 */
async function loadPluginFile(filePath: string): Promise<OvPlugin | null> {
	try {
		const mod = await import(filePath);
		const plugin: OvPlugin = mod.default;

		if (!plugin?.name || !Array.isArray(plugin?.commands)) {
			console.error(`plugin: ${filePath} — invalid format (missing name or commands)`);
			return null;
		}

		return plugin;
	} catch (err) {
		console.error(`plugin: failed to load ${filePath} — ${(err as Error).message}`);
		return null;
	}
}

/**
 * Register a plugin's commands onto the Commander program.
 */
function registerPlugin(program: Command, plugin: OvPlugin, ctx: PluginContext): void {
	for (const cmd of plugin.commands) {
		// Find parent command group or use top-level program
		let parent: Command = program;
		if (cmd.parent) {
			const found = program.commands.find((c) => c.name() === cmd.parent);
			if (!found) {
				console.error(
					`plugin ${plugin.name}: parent command "${cmd.parent}" not found, skipping "${cmd.name}"`,
				);
				continue;
			}
			parent = found;
		}

		// Check for conflicts with existing subcommands
		const existing = parent.commands.find((c) => c.name() === cmd.name);
		if (existing) {
			console.error(
				`plugin ${plugin.name}: command "${cmd.parent ? cmd.parent + " " : ""}${cmd.name}" already exists, skipping`,
			);
			continue;
		}

		// Register the subcommand
		const sub = parent.command(cmd.name).description(cmd.description);

		for (const arg of cmd.arguments ?? []) {
			if (arg.required) {
				sub.argument(`<${arg.name}>`, arg.description);
			} else {
				sub.argument(`[${arg.name}]`, arg.description);
			}
		}

		for (const opt of cmd.options ?? []) {
			if (opt.default !== undefined) {
				sub.option(opt.flag, opt.description, opt.default);
			} else {
				sub.option(opt.flag, opt.description);
			}
		}

		sub.action(async (...rawArgs: unknown[]) => {
			// Commander passes positional args first, then opts object, then Command
			const opts = rawArgs[rawArgs.length - 2] as Record<string, string>;
			const positionalArgs = rawArgs.slice(0, -2) as string[];

			// Merge positional args into opts by argument name
			const args: Record<string, string> = { ...opts };
			const argDefs = cmd.arguments ?? [];
			for (let i = 0; i < argDefs.length; i++) {
				const argDef = argDefs[i];
				const val = positionalArgs[i];
				if (argDef && val !== undefined) {
					args[argDef.name] = val;
				}
			}

			await cmd.action(args, ctx);
		});
	}
}

/**
 * Discover and load all plugins, then register their commands.
 *
 * Called once during CLI startup, after all built-in commands are registered.
 */
export async function loadPlugins(program: Command, projectRoot: string): Promise<void> {
	const ctx = buildContext(projectRoot);
	const pluginDirs = [
		join(projectRoot, ".overstory", "plugins"),
		join(homedir(), ".overstory", "plugins"),
	];

	for (const dir of pluginDirs) {
		if (!existsSync(dir)) continue;

		let files: string[];
		try {
			files = await readdir(dir);
		} catch {
			continue;
		}

		const tsFiles = files
			.filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.endsWith(".spec.ts"))
			.sort();

		for (const file of tsFiles) {
			const fullPath = join(dir, file);
			const plugin = await loadPluginFile(fullPath);
			if (plugin) {
				registerPlugin(program, plugin, ctx);
			}
		}
	}
}
