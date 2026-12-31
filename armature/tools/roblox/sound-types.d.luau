-- Only what the player of the sounds uses of Roblox, written down by hand from Roblox's documentation (2026-12-30), so luau-lsp can check its types without a download.
declare extern type EnumItem with
	Name: string
	Value: number
end
declare extern type InverseTapered_ extends EnumItem with
end
declare extern type AssetFetchStatus_ extends EnumItem with
end
declare Enum: { DistanceAttenuationMode: { InverseTapered: InverseTapered_ }, AssetFetchStatus: { Failure: AssetFetchStatus_, Success: AssetFetchStatus_ } }
declare extern type Vector3 with
	Magnitude: number
	function __sub(self, other: Vector3): Vector3
end
declare extern type CFrame with
	Position: Vector3
end
declare extern type NumberRange with
	Min: number
	Max: number
end
declare NumberRange: { new: (min: number, max: number?) -> NumberRange }
declare extern type RBXScriptConnection with
	Connected: boolean
	function Disconnect(self): ()
end
declare extern type RBXScriptSignal with
	function Connect(self, fn: (...any) -> ()): RBXScriptConnection
end
declare extern type Instance with
	Name: string
	Parent: Instance?
	function Clone(self): any
	function Destroy(self): ()
	function IsA(self, class: string): boolean
	function FindFirstChild(self, name: string, deep: boolean?): Instance?
	function FindFirstChildWhichIsA(self, class: string, deep: boolean?): Instance?
	function FindFirstAncestorWhichIsA(self, class: string): any
	function WaitForChild(self, name: string): Instance
	function GetAttribute(self, name: string): any
	function GetDescendants(self): { Instance }
	function GetPropertyChangedSignal(self, name: string): RBXScriptSignal
	DescendantAdded: RBXScriptSignal
	DescendantRemoving: RBXScriptSignal
end
declare extern type Folder extends Instance with
end
declare extern type BasePart extends Instance with
	Position: Vector3
end
declare extern type Model extends Instance with
	PrimaryPart: BasePart?
end
declare extern type Camera extends Instance with
	CFrame: CFrame
end
declare extern type Workspace extends Instance with
	CurrentCamera: Camera?
end
declare extern type Wire extends Instance with
	SourceInstance: Instance?
	TargetInstance: Instance?
end
declare extern type AudioPlayer extends Instance with
	Asset: string
	AutoPlay: boolean
	Looping: boolean
	Volume: number
	PlaybackSpeed: number
	PlaybackRegion: NumberRange
	TimePosition: number
	function Play(self, atTime: number?): number?
	function Stop(self, atTime: number?): number?
	function Cancel(self, action: number?): boolean
end
declare extern type AudioPitchShifter extends Instance with
	Pitch: number
end
declare extern type AudioListener extends Instance with
	AudioInteractionGroup: string
end
declare extern type AudioDeviceOutput extends Instance with
end
declare extern type AudioEmitter extends Instance with
	AudioInteractionGroup: string
	DistanceAttenuationMode: InverseTapered_
	DistanceAttenuationBounds: NumberRange
end
declare extern type Animation extends Instance with
	AnimationId: string
end
declare extern type AnimationTrack extends Instance with
	Animation: Animation?
	IsPlaying: boolean
	Length: number
	Looped: boolean
	Speed: number
	TimePosition: number
end
declare extern type Animator extends Instance with
	AnimationPlayed: RBXScriptSignal
	function GetPlayingAnimationTracks(self): { AnimationTrack }
end
declare extern type ContentProvider extends Instance with
	function PreloadAsync(self, list: { any }, fn: ((string, AssetFetchStatus_) -> ())?): ()
end
declare extern type HttpService extends Instance with
	function GenerateGUID(self, braces: boolean?): string
end
declare extern type RunService extends Instance with
	PostSimulation: RBXScriptSignal
	function IsClient(self): boolean
end
declare extern type SoundService extends Instance with
	function GetMixerTime(self): number
end
declare extern type DataModel extends Instance with
	function GetService(self, name: string): any
end
declare game: DataModel
declare workspace: Workspace
declare script: Instance
declare function warn(...: any): ()
declare task: { spawn: (fn: () -> ()) -> () }
declare Instance: { new: ((name: "Wire") -> Wire) & ((name: "Folder") -> Folder) & ((name: "AudioListener") -> AudioListener) & ((name: "AudioDeviceOutput") -> AudioDeviceOutput) & ((name: "AudioEmitter") -> AudioEmitter) & ((name: "AudioPitchShifter") -> AudioPitchShifter) }
