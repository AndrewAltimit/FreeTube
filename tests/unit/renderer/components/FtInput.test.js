import { describe, expect, it, vi } from 'vitest'

import { mountComponent } from './helpers/mount.js'

vi.mock('../../../../src/renderer/store/index', () => ({
  default: {
    getters: { getBarColor: false },
    dispatch: async () => ({ urlType: 'invalid_url' }),
  },
}))

const { default: FtInput } = await import('../../../../src/renderer/components/FtInput/FtInput.vue')

async function mountWithSelectedSuggestion() {
  const wrapper = mountComponent(FtInput, {
    props: { placeholder: 'Search', isSearch: true, value: 'ca', dataList: ['cats'] },
  })
  const input = wrapper.find('input')
  await input.trigger('keydown', { key: 'ArrowDown' })
  expect(input.element.value).toBe('cats')
  return { wrapper, input }
}

describe('FtInput with a suggestion selected', () => {
  it.each([
    ['Ctrl+C', { key: 'c', ctrlKey: true }],
    ['Ctrl+V', { key: 'v', ctrlKey: true }],
    ['Cmd+A', { key: 'a', metaKey: true }],
  ])('leaves %s to the browser', async (_, init) => {
    const { wrapper, input } = await mountWithSelectedSuggestion()
    const event = new KeyboardEvent('keydown', { ...init, cancelable: true })

    input.element.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
    expect(wrapper.emitted('input')).toBeUndefined()
  })

  it.each([
    ['a plain key', { key: 's' }, 'catss'],
    ['an AltGr character', { key: '@', ctrlKey: true, altKey: true }, 'cats@'],
  ])('appends %s to the suggestion', async (_, init, expected) => {
    const { wrapper, input } = await mountWithSelectedSuggestion()

    await input.trigger('keydown', init)

    expect(wrapper.emitted('input')).toEqual([[expected]])
  })
})
