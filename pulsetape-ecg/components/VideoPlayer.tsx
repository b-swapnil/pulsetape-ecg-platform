import { useEvent } from 'expo';
import { useVideoPlayer, VideoSource, VideoView } from 'expo-video';
import { Button, StyleSheet, View } from 'react-native';
export const VideoPlayer = ({
    source,
    loop = false,
    aspectRatio = 16 / 9,
}: {
    source: VideoSource;
    loop?: boolean;
    aspectRatio?: number;
}) => {
    const player = useVideoPlayer(source, (player) => {
        player.loop = loop;
        player.play();
    });

    const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player.playing });

    return (
        <View style={styles.contentContainer}>
            <VideoView
                style={{
                    ...styles.video,
                    aspectRatio,
                }}
                player={player}
                allowsFullscreen
                allowsPictureInPicture
            />
            <View style={styles.controlsContainer}>
                <Button
                    title={isPlaying ? 'Pause' : 'Play'}
                    onPress={() => {
                        if (isPlaying) {
                            player.pause();
                        } else {
                            player.play();
                        }
                    }}
                />
            </View>
        </View>
    );
};

const styles = StyleSheet.create({
    contentContainer: {
        flex: 1,
        padding: 10,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 20,
    },
    video: {
        width: '100%',
        minWidth: '100%',
        height: 'auto',
    },
    controlsContainer: {
        padding: 10,
    },
});
