import type { LittleHeroApi } from '../../shared/models'

declare global {
  interface Window {
    littleHero: LittleHeroApi
  }
}

export {}
