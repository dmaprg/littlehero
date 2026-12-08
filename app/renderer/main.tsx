import { createRoot } from 'react-dom/client'
import type { HeroAPI } from '../shared/contract'
import './base.css'
import { Settings } from './Settings'
import { Studio } from './Studio'

declare global {
  interface Window { hero: HeroAPI }
}

const isSettings = new URLSearchParams(location.search).get('view') === 'settings'
document.title = isSettings ? '偏好设置 · Little Hero' : 'Little Hero'
const element = document.getElementById('root')
if (element) createRoot(element).render(isSettings ? <Settings /> : <Studio />)
