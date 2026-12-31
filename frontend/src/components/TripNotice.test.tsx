import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { TripNotice } from './TripNotice'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

test('dice lo que mide para que los botones del mapa se aparten, y al quitarse lo borra', () => {
  const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(92)
  const notice = (title: string) => <TripNotice icon="route" title={title} seconds={20} onDismiss={() => {}} />
  const { container, rerender } = render(notice('Seguimos hacia un sitio de nombre largo'))
  expect(container.style.getPropertyValue('--notice')).toBe('92px')
  height.mockReturnValue(64)
  rerender(notice('Seguimos'))
  expect(container.style.getPropertyValue('--notice')).toBe('64px')
  rerender(<></>)
  expect(container.style.getPropertyValue('--notice')).toBe('')
})
