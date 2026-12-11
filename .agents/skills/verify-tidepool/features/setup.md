# Assistant setup and settings

Connect a local agent, name an assistant, and view its configuration.

## Sub-features

- Initial connection and naming; replacement connection for a migrated assistant; inspect identity and connection settings.

## How to get to it (user POV)

Follow the initial setup screen, `选择新连接` on the migration notice, or `编辑助手` and `模型与连接设置 ›` for an existing connected assistant.

## Driving it with native computer use

Preconditions: a suitable local CLI and account are available for connection tests. Inspect the displayed setup or migration state first. To inspect settings, open `编辑助手` or `打开事项面板`, then `模型与连接设置 ›`, and verify the displayed controls. Close without saving unless the task explicitly calls for a setting change. For initial setup or migration, follow the actual screen and verify connection and the named assistant after completion.

## Gotchas

Connecting or migrating changes real settings and may start a CLI or incur model usage. Do not change the user's existing connection merely to satisfy a smoke test. A disabled `编辑助手` during migration is not a successful settings test.
