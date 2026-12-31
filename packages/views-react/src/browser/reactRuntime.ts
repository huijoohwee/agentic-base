import * as React from 'react'
import * as ReactDOM from 'react-dom'
import * as ReactDOMClient from 'react-dom/client'
import * as jsxRuntime from 'react/jsx-runtime'

/**
 * The React in this artifact, by import name. A page that ships this artifact beside other prebuilt views can build
 * those views against it, so the page carries one React instead of one for each view.
 */
export const reactRuntime = {
  react: React, 'react-dom': ReactDOM, 'react-dom/client': ReactDOMClient, 'react/jsx-runtime': jsxRuntime,
}
