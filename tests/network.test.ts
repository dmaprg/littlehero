import { describe, expect, it } from 'vitest'
import { checkEndpoint, classifyHost } from '../src/shared/network'

describe('checkEndpoint', () => {
  it('classifies loopback, private, and blocked hosts', () => {
    expect(classifyHost('localhost')).toBe('loopback')
    expect(classifyHost('127.0.0.1')).toBe('loopback')
    expect(classifyHost('192.168.1.8')).toBe('private')
    expect(classifyHost('10.1.2.3')).toBe('private')
    expect(classifyHost('169.254.169.254')).toBe('blocked')
  })

  it('allows a local video service on the machine or LAN only', () => {
    expect(checkEndpoint('http://127.0.0.1:8788/v1', 'local')).toBeNull()
    expect(checkEndpoint('http://192.168.0.20:8788/v1', 'local')).toBeNull()
    expect(checkEndpoint('https://videos.example.com/v1', 'local')).toMatch(/云端/)
  })

  it('requires a public https address for cloud APIs', () => {
    expect(checkEndpoint('https://api.example.com/v1', 'api')).toBeNull()
    expect(checkEndpoint('http://api.example.com/v1', 'api')).toMatch(/https/)
    expect(checkEndpoint('https://127.0.0.1/v1', 'api')).toMatch(/公网/)
    expect(checkEndpoint('https://user:secret@api.example.com/v1', 'api')).toMatch(/密码/)
  })
})
