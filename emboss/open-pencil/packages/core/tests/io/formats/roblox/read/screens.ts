import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { readRobloxScreen, type RobloxSource } from '#core/io/formats/roblox/read'
import { addReadLayers } from '#core/io/formats/roblox/read/layers'

const udim2 = (name: string, xs: number, xo: number, ys: number, yo: number) =>
  `<UDim2 name="${name}"><XS>${xs}</XS><XO>${xo}</XO><YS>${ys}</YS><YO>${yo}</YO></UDim2>`
const color3 = (name: string, r: number, g: number, b: number) =>
  `<Color3 name="${name}"><R>${r}</R><G>${g}</G><B>${b}</B></Color3>`

/**
 * A shop screen as a game would have it: scripts inside, names used twice, sizes by offset and by
 * share, a padded list, and settings the design has nothing for.
 */
export const SHOP = `<roblox xmlns:xmime="http://www.w3.org/2005/05/xmlmime" version="4">
	<Meta name="ExplicitAutoJoints">true</Meta>
	<External>null</External>
	<Item class="ScreenGui" referent="RBXAAA">
		<Properties>
			<string name="Name">Shop</string>
			<bool name="ResetOnSpawn">false</bool>
			<token name="ScreenInsets">0</token>
			<token name="ZIndexBehavior">1</token>
		</Properties>
		<Item class="LocalScript" referent="RBXAAB">
			<Properties>
				<string name="Name">Panel</string>
				<ProtectedString name="Source"><![CDATA[if a < b and c > d then print("Buy & sell </Item>") end]]></ProtectedString>
			</Properties>
		</Item>
		<Item class="Frame" referent="RBXAAC">
			<Properties>
				<string name="Name">Panel</string>
				<Vector2 name="AnchorPoint"><X>0.5</X><Y>0.5</Y></Vector2>
				${color3('BackgroundColor3', 0.2, 0.2, 0.4)}
				<float name="BackgroundTransparency">0.25</float>
				<int name="BorderSizePixel">0</int>
				${udim2('Position', 0.5, 0, 0.5, 20)}
				${udim2('Size', 0.5, 0, 0, 400)}
				<int name="ZIndex">2</int>
				<BinaryString name="AttributesSerialize">AQAAAAQAAABLaW5kAgQAAABTaG9w</BinaryString>
			</Properties>
			<Item class="UICorner" referent="RBXAAD">
				<Properties>
					<UDim name="CornerRadius"><S>0</S><O>12</O></UDim>
					<string name="Name">UICorner</string>
				</Properties>
			</Item>
			<Item class="UIPadding" referent="RBXAAE">
				<Properties>
					<UDim name="PaddingLeft"><S>0</S><O>20</O></UDim>
					<UDim name="PaddingTop"><S>0.1</S><O>0</O></UDim>
				</Properties>
			</Item>
			<Item class="TextLabel" referent="RBXAAF">
				<Properties>
					<string name="Name">Title</string>
					<float name="BackgroundTransparency">1</float>
					<Font name="FontFace"><Family><url>rbxasset://fonts/families/FredokaOne.json</url></Family><Weight>400</Weight><Style>Normal</Style></Font>
					${udim2('Position', 0, 0, 0, 0)}
					${udim2('Size', 0, 300, 0, 40)}
					<string name="Text">Buy &amp; sell</string>
					${color3('TextColor3', 1, 1, 1)}
					<float name="TextSize">24</float>
					<token name="TextXAlignment">0</token>
				</Properties>
			</Item>
			<Item class="Frame" referent="RBXAAG">
				<Properties>
					<string name="Name">Items</string>
					<float name="BackgroundTransparency">1</float>
					${udim2('Position', 0, 0, 0, 60)}
					${udim2('Size', 1, -20, 0, 100)}
				</Properties>
				<Item class="UIListLayout" referent="RBXAAH">
					<Properties>
						<token name="FillDirection">0</token>
						<UDim name="Padding"><S>0</S><O>10</O></UDim>
						<token name="SortOrder">2</token>
					</Properties>
				</Item>
				<Item class="TextButton" referent="RBXAAI">
					<Properties>
						<string name="Name">Buy</string>
						${color3('BackgroundColor3', 0, 0.5, 0)}
						<int name="BorderSizePixel">0</int>
						<int name="LayoutOrder">2</int>
						${udim2('Size', 0, 100, 1, 0)}
						<string name="Text">Buy</string>
						<bool name="TextScaled">true</bool>
					</Properties>
					<Item class="UIStroke" referent="RBXAAJ">
						<Properties>
							<token name="ApplyStrokeMode">1</token>
							${color3('Color', 0, 0, 0)}
							<float name="Thickness">3</float>
						</Properties>
					</Item>
					<Item class="Script" referent="RBXAAK">
						<Properties>
							<ProtectedString name="Source">script.Parent.Activated:Connect(buy)</ProtectedString>
						</Properties>
					</Item>
				</Item>
				<Item class="TextButton" referent="RBXAAL">
					<Properties>
						<string name="Name">Buy</string>
						${color3('BackgroundColor3', 0.5, 0, 0)}
						<int name="BorderSizePixel">0</int>
						<int name="LayoutOrder">1</int>
						${udim2('Size', 0, 140, 1, 0)}
						<string name="Text"></string>
					</Properties>
				</Item>
			</Item>
		</Item>
	</Item>
</roblox>
`

export interface OpenedScreen {
  graph: SceneGraph
  root: SceneNode
  notShown: string[]
  /** The layer at a path of names, a name met twice as `name 2`. */
  layer: (path: string) => SceneNode
}

export async function openScreen(source: RobloxSource): Promise<OpenedScreen> {
  const read = await readRobloxScreen(source)
  const graph = new SceneGraph()
  const root = addReadLayers(graph, graph.getPages()[0].id, read.root, { x: 100, y: 50 })
  const layer = (path: string) => {
    let at = root
    for (const step of path.split('/')) {
      const [, name, nth = '1'] = expectDefined(/^(.*?)(?: (\d+))?$/.exec(step))
      const named = graph.getChildren(at.id).filter((child) => child.name === name)
      at = expectDefined(named[Number(nth) - 1], `${step} of ${path}`)
    }
    return at
  }
  return { graph, root, notShown: read.notShown, layer }
}

export const boxOf = ({ x, y, width, height }: SceneNode) =>
  [x, y, width, height].map((value) => Number(value.toFixed(2)))
