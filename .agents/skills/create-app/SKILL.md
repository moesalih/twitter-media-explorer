---
name: create-app
description: >-
  Create a new app from https://github.com/moesalih/template-nextjs. Creates a
  GitHub repo with gh, sets the Worker name in wrangler.jsonc, deploys once
  with Wrangler, then connects the repo to that Worker with cf. Use when the
  user asks to create a new app, scaffold a project from this template, or
  deploy a new Worker from this repo. The template does not need to be
  checked out.
---

# Create a new app

The template is https://github.com/moesalih/template-nextjs. Do not clone it. `gh repo create --template` copies it into a new repo. Run from any directory. The new app is cloned into the current directory, unless that directory is already inside a git repo, in which case use the parent directory so the app is not nested.

The first deploy is `pnpm deploy` in the new repo. Do not set `CLOUDFLARE_API_TOKEN`. `cf auth login` and `wrangler login` are separate.

Ask for the app name if the user did not give one. Use that name, lowercased, with spaces turned into hyphens, for the GitHub repo and for `name` in `wrangler.jsonc`. Stop if it is not only lowercase letters, numbers, and hyphens. Create the repo as private unless the user asks for public. Put it on the logged-in GitHub user unless the user names an owner.

## Before starting

`gh auth status` and `cf auth whoami` must succeed. If either fails, stop and tell the user to run `gh auth login` or `cf auth login`. Do not start those logins yourself.

The template must be a GitHub template repository:

```bash
gh repo view moesalih/template-nextjs --json isTemplate
```

If `isTemplate` is false, stop and tell the user to turn on **Template repository** in the settings for https://github.com/moesalih/template-nextjs.

## 1. Create the GitHub repo

```bash
gh repo create <name> --template moesalih/template-nextjs --private --clone
```

Use `--public` instead of `--private` when the user asked for a public repo.

Read the GitHub ids:

```bash
gh api user --jq '{id: .id, login: .login}'
gh api repos/<owner>/<name> --jq '{id: .id, name: .name}'
```

`<owner>` is the user login, or the owner the user named.

## 2. Set the Worker name and deploy

In the new checkout, change only the top-level `name` in `wrangler.jsonc` to the app name. Commit that change and push it to `main`.

Install dependencies, then confirm Wrangler is logged in:

```bash
pnpm install
pnpm exec wrangler whoami
```

If Wrangler is not logged in, stop and tell the user to run `pnpm exec wrangler login`.

Deploy. This creates the Worker using the name in `wrangler.jsonc` and publishes the app:

```bash
pnpm deploy
```

Read the Worker id. That id is the script tag for the next step.

```bash
cf workers get <name>
```

## 3. Connect the repo

List build tokens and use an existing `build_token_uuid`:

```bash
cf builds tokens list
```

If the list is empty, stop. Tell the user to create a Workers Builds API token in the dashboard. Do not run `cf builds tokens create`.

Use the same build configuration as the Cloudflare dashboard for this template. `<github-user-id>` and `<repo-id>` are the numeric ids from step 1, as strings. The version command is the preview deploy command.

```bash
cf builds workers create <script-tag> \
  --git-repository-provider-type github \
  --git-repository-provider-account-id <github-user-id> \
  --git-repository-provider-account-name <github-login> \
  --git-repository-repo-id <repo-id> \
  --git-repository-repo-name <name> \
  --git-repository-branch main \
  --production-settings-root-directory / \
  --production-settings-build-command "npm run build" \
  --production-settings-deploy-command "npm run deploy" \
  --production-settings-build-token-uuid <build-token-uuid> \
  --previews-enabled true \
  --previews-base-config-root-directory / \
  --previews-base-config-build-command "npm run build" \
  --previews-base-config-deploy-command "npx opennextjs-cloudflare build && npx opennextjs-cloudflare upload" \
  --previews-base-config-build-token-uuid <build-token-uuid>
```

If this fails because GitHub is not authorized, stop. Tell the user to install and authorize the Cloudflare Workers & Pages GitHub App on that GitHub account, once, then retry this step.

Do not start another build. `pnpm deploy` already published this commit. Later pushes to `main` deploy through Workers Builds.

## 4. Report

Tell the user the GitHub repo URL, the local checkout path, the Worker name, and the `workers.dev` URL from the deploy output.
