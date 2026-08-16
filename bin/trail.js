#!/usr/bin/env node
// trail 命令行入口
import { main } from '../lib/cli.js'

process.exitCode = main(process.argv.slice(2))
