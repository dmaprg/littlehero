// Official Comfy-Org/Wan-2.2 LFS metadata at this immutable repository revision.
const revision = '5df3a4a3ed0628002308022198249dbbbd045d09'

export const wanModels = {
  diffusion: {
    directory: 'diffusion_models',
    name: 'wan2.2_ti2v_5B_fp16.safetensors',
    bytes: 9_999_658_848,
    sha256: '456f901338bd9eadbded3828b819109a9b68e8a525ca5cf8d0049a69fcfeca1e'
  },
  encoder: {
    directory: 'text_encoders',
    name: 'umt5_xxl_fp8_e4m3fn_scaled.safetensors',
    bytes: 6_735_906_897,
    sha256: 'c3355d30191f1f066b26d93fba017ae9809dce6c627dda5f6a66eaa651204f68'
  },
  vae: {
    directory: 'vae',
    name: 'wan2.2_vae.safetensors',
    bytes: 1_409_400_960,
    sha256: 'e40321bd36b9709991dae2530eb4ac303dd168276980d3e9bc4b6e2b75fed156'
  }
} as const

export function wanDownloadUrl(asset: { directory: string; name: string }): URL {
  return new URL(`https://huggingface.co/Comfy-Org/Wan-2.2/resolve/${revision}/split_files/${asset.directory}/${asset.name}`)
}
