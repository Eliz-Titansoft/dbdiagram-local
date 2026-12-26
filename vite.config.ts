import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

// The file as it was where the current branch left `base`, read from the git repo that holds
// the file. That commit is already in the branch, so nothing is fetched.
function baseVersion(file: string, base: string): { commit: string; source: string } {
  const dir = path.dirname(file)
  const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
  if (base.startsWith('-')) throw new Error(`DBML_BASE is not a branch, tag or commit: ${base}`)
  let prefix: string
  try {
    prefix = git('rev-parse', '--show-prefix').trim()
  } catch {
    throw new Error(`${dir} is not in a git repository.`)
  }
  let commit: string
  try {
    commit = git('merge-base', 'HEAD', base).trim()
  } catch {
    throw new Error(`git cannot find where this branch left ${base}. Check the name, or run git fetch.`)
  }
  try {
    return { commit, source: git('show', `${commit}:${prefix}${path.basename(file)}`) }
  } catch {
    throw new Error(`${path.basename(file)} is not in ${base} at ${commit.slice(0, 7)}, where this branch left it.`)
  }
}

// Serves one DBML file from disk at /__dbml while `npm run dev` runs, and tells the page
// to reload it when the file changes. Set DBML_FILE to the file's path. Without it the
// page starts with the sample and the file picker. With DBML_BASE set to a branch, tag or
// commit, /__dbml-base serves the version to compare with.
function dbmlFile(): Plugin {
  const file = process.env.DBML_FILE ? path.resolve(process.env.DBML_FILE) : null
  return {
    name: 'dbml-file',
    configureServer(server) {
      server.middlewares.use('/__dbml', (_req, res) => {
        if (!file || !fs.existsSync(file)) {
          res.statusCode = 404
          res.end('DBML_FILE is not set or does not exist')
          return
        }
        res.setHeader('Content-Type', 'text/plain; charset=utf-8')
        res.setHeader('X-Dbml-File', file)
        res.end(fs.readFileSync(file, 'utf8'))
      })
      const base = process.env.DBML_BASE
      server.middlewares.use('/__dbml-base', (_req, res) => {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8')
        res.setHeader('X-Dbml-Base', base ?? '')
        if (!file || !base) {
          res.statusCode = 204
          res.end()
          return
        }
        try {
          const { commit, source } = baseVersion(file, base)
          res.setHeader('X-Dbml-Base-Commit', commit.slice(0, 7))
          res.end(source)
        } catch (e) {
          res.statusCode = 404
          res.end((e as Error).message)
        }
      })
      if (file) {
        server.watcher.add(file)
        server.watcher.on('change', (changed) => {
          if (path.resolve(changed) === file) server.ws.send({ type: 'custom', event: 'dbml:changed' })
        })
      }
    },
  }
}

// GitHub Pages serves a project site under /<repo>/, so the Pages build sets BASE_PATH.
export default defineConfig({
  base: process.env.BASE_PATH ?? '/',
  plugins: [vue(), dbmlFile()],
})
